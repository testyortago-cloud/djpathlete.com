// functions/src/study/video-source.ts — everything that runs ffmpeg for Study: on videos, and on the spoken audio (toFlac
// and joinSpeech). A video is never downloaded:
// ffmpeg reads it from Storage in ranges, and only small mp3 pieces or pictures reach /tmp (which is memory here).
import { spawn } from "node:child_process"
import { randomUUID } from "node:crypto"
import { mkdtemp, readdir, rm, stat } from "node:fs/promises"
import { createServer } from "node:http"
import type { AddressInfo } from "node:net"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { Readable } from "node:stream"
import { pipeline } from "node:stream/promises"
import type { ReadableStream as WebStream } from "node:stream/web"
import ffmpegPath from "ffmpeg-static"
import { FRAME_SECONDS } from "./chunk.js"
import { studyBucket } from "./output.js"

export const MAX_VIDEO_SECONDS = 4 * 60 * 60
/** A container's length is often a few hundredths over the real one, so whole seconds are compared. */
export const isTooLong = (seconds: number) => Math.floor(seconds) > MAX_VIDEO_SECONDS
/** Sound is cut into pieces this long; each is one speech-to-text request. */
export const PIECE_SECONDS = 600

/**
 * One second at 32 kbps. A video of exactly 20 minutes gives a third piece holding a few hundredths of a second of
 * encoder padding; speech-to-text may refuse a clip that short, and that would fail the whole file.
 */
const MIN_PIECE_BYTES = 4000

/** Longer than the 30 minutes a task can run. */
const SIGNED_URL_MS = 2 * 60 * 60 * 1000
const PROBE_TIMEOUT_MS = 2 * 60_000
const AUDIO_TIMEOUT_MS = 15 * 60_000
/** Below the task's 30 minutes, so a stuck run still has time to record that there are no pictures. */
const FRAMES_TIMEOUT_MS = 22 * 60_000

/**
 * Hands `use` a local address that ffmpeg can read the video from, and closes it afterwards.
 *
 * Why not give ffmpeg the signed URL itself: the Linux ffmpeg that ffmpeg-static installs is statically linked and
 * cannot look up host names. Given https://storage.googleapis.com/… it crashes (checked in an Ubuntu container,
 * 2026-12-18); the Mac build works, so it would only ever fail once deployed. Node fetches the same ranges instead.
 *
 * Do only ffmpeg's work inside `use`: whether the whole video could be read is known when it returns (withLocalUrl).
 */
export async function withStudyVideo<T>(storagePath: string, use: (url: string) => Promise<T>): Promise<T> {
  const [signedUrl] = await studyBucket()
    .file(storagePath)
    .getSignedUrl({ version: "v4", action: "read", expires: Date.now() + SIGNED_URL_MS })
  return withLocalUrl(signedUrl, use)
}

/**
 * Throws if reading the video broke off for good, even though `use` succeeded: ffmpeg takes a connection it could not
 * get back for the end of the video and exits 0, which would pass off part of a video as all of it. A break that is
 * followed by more of the video was recovered, and ffmpeg closing a connection itself (it does, to seek) is no break.
 */
export async function withLocalUrl<T>(remoteUrl: string, use: (url: string) => Promise<T>): Promise<T> {
  let broken: Error | null = null
  const path = `/${randomUUID()}`
  const server = createServer(async (req, res) => {
    const abort = new AbortController()
    res.on("close", () => abort.abort()) // ffmpeg seeks by dropping the connection and asking for another range
    try {
      if (req.url !== path) {
        res.writeHead(404).end()
        return
      }
      const upstream = await fetch(remoteUrl, {
        headers: req.headers.range ? { range: req.headers.range } : {},
        signal: abort.signal,
      }).catch((err: Error) => {
        if (!abort.signal.aborted) broken = err
        throw err
      })
      // 416 is ffmpeg asking for what comes after the last byte: nothing is missing.
      if (!upstream.ok && upstream.status !== 416) broken = new Error(`Storage answered ${upstream.status}`)
      const headers: Record<string, string> = {}
      for (const name of ["content-type", "content-length", "content-range", "accept-ranges"]) {
        const value = upstream.headers.get(name)
        if (value) headers[name] = value
      }
      res.writeHead(upstream.status, headers)
      if (!upstream.body) {
        res.end()
        return
      }
      const body = Readable.fromWeb(upstream.body as WebStream)
      // Judged here, where the bytes arrive: by the time the pipeline rejects, both ends are closed either way.
      const watched = async function* () {
        try {
          for await (const bytes of body) {
            if (upstream.ok) broken = null
            yield bytes
          }
        } catch (err) {
          if (!abort.signal.aborted) {
            broken = err as Error
            console.warn("[study] reading the video was interrupted", broken.message)
          }
          throw err
        }
      }
      await pipeline(watched, res)
    } catch {
      res.destroy() // ffmpeg asks again from where it was (-reconnect)
    }
  })
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject)
    server.listen(0, "127.0.0.1", resolve)
  })
  try {
    const result = await use(`http://127.0.0.1:${(server.address() as AddressInfo).port}${path}`)
    if (broken) throw new Error("[study] the video could not be read to its end", { cause: broken })
    return result
  } finally {
    server.closeAllConnections()
    server.close()
  }
}

/** A temp folder for `use`, always removed. */
export async function withWorkDir<T>(use: (dir: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), "study-video-"))
  try {
    return await use(dir)
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

const STDERR_KEEP = 64 * 1024

interface RunOptions {
  /** Kills ffmpeg when it fires; the call then rejects with the signal's reason. */
  signal?: AbortSignal
  /** ffmpeg waits 1, 3, 7, … seconds between tries and gives up when the next wait would be longer than this. */
  reconnectSeconds?: number
}

function runFfmpeg(
  args: string[],
  timeout: number,
  signal?: AbortSignal,
): Promise<{ code: number | null; stderr: string }> {
  signal?.throwIfAborted()
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpegPath as unknown as string, ["-nostdin", "-hide_banner", "-nostats", ...args], {
      stdio: ["ignore", "ignore", "pipe"],
      timeout,
      signal,
      killSignal: "SIGKILL",
    })
    let stderr = ""
    child.stderr.on("data", (c: Buffer) => (stderr = (stderr + c.toString("utf8")).slice(-STDERR_KEEP)))
    // Stopped by the signal: wait for "close", so ffmpeg is gone before its folder is removed.
    child.on("error", (err) => signal?.aborted || reject(err))
    child.on("close", (code) => (signal?.aborted ? reject(signal.reason) : resolve({ code, stderr })))
  })
}

async function mustRun(what: string, args: string[], timeout: number, signal?: AbortSignal): Promise<string> {
  const { code, stderr } = await runFfmpeg(args, timeout, signal)
  if (code !== 0) throw new Error(`[study] ffmpeg could not ${what} (exit ${code}): ${stderr.slice(-1000)}`)
  return stderr
}

const READ = (url: string, { reconnectSeconds = 30 }: RunOptions) =>
  /^https?:/.test(url)
    ? [
        ...["-reconnect", "1", "-reconnect_on_network_error", "1"],
        ...["-reconnect_delay_max", String(reconnectSeconds), "-i", url],
      ]
    : ["-i", url]

function clock(match: RegExpMatchArray | undefined): number | null {
  return match ? Number(match[1]) * 3600 + Number(match[2]) * 60 + Number(match[3]) : null
}

/** What ffmpeg says about a file. The length is null when the file does not carry one (some browser recordings). */
export function parseProbe(stderr: string): { seconds: number | null; hasAudio: boolean } | null {
  if (!/^Input #0/m.test(stderr)) return null // it could not be opened at all
  return {
    seconds: clock([...stderr.matchAll(/Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/g)][0]),
    hasAudio: /Stream #0:\d+.*: Audio:/.test(stderr),
  }
}

export async function probeVideo(
  url: string,
  options: RunOptions = {},
): Promise<{ seconds: number | null; hasAudio: boolean }> {
  // With no output named, ffmpeg prints what the file is and exits 1.
  const { stderr } = await runFfmpeg(READ(url, options), PROBE_TIMEOUT_MS, options.signal)
  const probe = parseProbe(stderr)
  if (!probe) throw new Error(`[study] ffmpeg could not open the video: ${stderr.slice(-1000)}`)
  return probe
}

/**
 * The sound as 10-minute mono 32 kbps mp3 pieces, in order, and how many seconds were written. Silence fills any gap
 * at the start or inside the sound, so a second in the pieces is the same second in the video.
 */
export async function extractAudio(
  url: string,
  dir: string,
  options: RunOptions = {},
): Promise<{ pieces: string[]; seconds: number | null }> {
  const args = [
    ...READ(url, options),
    ...["-map", "0:a:0", "-af", "aresample=async=1:first_pts=0", "-ac", "1", "-ar", "16000"],
    ...["-c:a", "libmp3lame", "-b:a", "32k"],
    // A video that does not say how long it is cannot be refused first, so it is never read far past the limit.
    ...["-t", String(MAX_VIDEO_SECONDS + 5)],
    ...["-f", "segment", "-segment_time", String(PIECE_SECONDS), "-reset_timestamps", "1", join(dir, "%03d.mp3")],
  ]
  const stderr = await mustRun("take the sound", args, AUDIO_TIMEOUT_MS, options.signal)
  const pieces = await outputs(dir, ".mp3")
  const tail = pieces.at(-1)
  if (tail && (await stat(tail)).size < MIN_PIECE_BYTES) pieces.pop()
  return {
    pieces,
    seconds: clock([...stderr.matchAll(/time=(\d+):(\d+):(\d+(?:\.\d+)?)/g)].at(-1)),
  }
}

/** One picture every 15 seconds, 640 px wide, in order: the first is second 0, the next second 15. */
export async function extractFrames(url: string, dir: string, options: RunOptions = {}): Promise<string[]> {
  const args = [
    // Key frames only: decoding every frame of a long video would not fit in the task's time.
    ...["-skip_frame", "nokey", ...READ(url, options), "-map", "0:v:0"],
    // round=up: picture n is the last key frame at or before its second, never one from later in the video.
    ...["-vf", `fps=fps=1/${FRAME_SECONDS}:start_time=0:round=up,scale=640:-2`],
    ...["-c:v", "libwebp", "-quality", "75", "-f", "image2", join(dir, "%06d.webp")],
  ]
  await mustRun("take the pictures", args, FRAMES_TIMEOUT_MS, options.signal)
  return outputs(dir, ".webp")
}

/** One spoken piece, kept without loss and at about half the size, and its measured length in seconds. */
export async function toFlac(wavPath: string, flacPath: string, signal?: AbortSignal): Promise<number> {
  const args = ["-y", "-i", wavPath, "-ac", "1", "-ar", "24000", "-c:a", "flac", flacPath]
  await mustRun("keep the speech", args, PROBE_TIMEOUT_MS, signal)
  return (await probeVideo(flacPath, { signal })).seconds ?? 0
}

/** Pieces from toFlac, one after another, each with `pause` seconds of silence after it, as one mono 64 kbps mp3. */
export async function joinSpeech(
  pieces: { path: string; pause: number }[],
  mp3Path: string,
  signal?: AbortSignal,
): Promise<void> {
  const padded = pieces.map(({ pause }, i) => `[${i}:a]${pause ? `apad=pad_dur=${pause}` : "anull"}[p${i}];`).join("")
  const all = pieces.map((_, i) => `[p${i}]`).join("")
  const args = [
    ...["-y", ...pieces.flatMap((p) => ["-i", p.path])],
    ...["-filter_complex", `${padded}${all}concat=n=${pieces.length}:v=0:a=1[out]`],
    ...["-map", "[out]", "-ac", "1", "-c:a", "libmp3lame", "-b:a", "64k", mp3Path],
  ]
  await mustRun("join the speech", args, AUDIO_TIMEOUT_MS, signal)
}

async function outputs(dir: string, ext: string): Promise<string[]> {
  return (await readdir(dir))
    .filter((f) => f.endsWith(ext))
    .sort()
    .map((f) => join(dir, f))
}
