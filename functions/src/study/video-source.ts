// functions/src/study/video-source.ts — everything that runs ffmpeg on a Study video. The video is never downloaded:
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
 */
export async function withStudyVideo<T>(storagePath: string, use: (url: string) => Promise<T>): Promise<T> {
  const [signedUrl] = await studyBucket()
    .file(storagePath)
    .getSignedUrl({ version: "v4", action: "read", expires: Date.now() + SIGNED_URL_MS })
  return withLocalUrl(signedUrl, use)
}

export async function withLocalUrl<T>(remoteUrl: string, use: (url: string) => Promise<T>): Promise<T> {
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
      })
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
      await pipeline(Readable.fromWeb(upstream.body as WebStream), res)
    } catch (err) {
      if (!abort.signal.aborted) console.warn("[study] reading the video was interrupted", (err as Error).message)
      res.destroy() // ffmpeg asks again from where it was (-reconnect)
    }
  })
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject)
    server.listen(0, "127.0.0.1", resolve)
  })
  try {
    return await use(`http://127.0.0.1:${(server.address() as AddressInfo).port}${path}`)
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

function runFfmpeg(args: string[], timeout: number): Promise<{ code: number | null; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(ffmpegPath as unknown as string, ["-nostdin", "-hide_banner", "-nostats", ...args], {
      stdio: ["ignore", "ignore", "pipe"],
      timeout,
      killSignal: "SIGKILL",
    })
    let stderr = ""
    child.stderr.on("data", (c: Buffer) => (stderr = (stderr + c.toString("utf8")).slice(-STDERR_KEEP)))
    child.on("error", reject)
    child.on("close", (code) => resolve({ code, stderr }))
  })
}

async function mustRun(what: string, args: string[], timeout: number): Promise<string> {
  const { code, stderr } = await runFfmpeg(args, timeout)
  if (code !== 0) throw new Error(`[study] ffmpeg could not ${what} (exit ${code}): ${stderr.slice(-1000)}`)
  return stderr
}

const READ = (url: string) =>
  /^https?:/.test(url)
    ? ["-reconnect", "1", "-reconnect_on_network_error", "1", "-reconnect_delay_max", "30", "-i", url]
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

export async function probeVideo(url: string): Promise<{ seconds: number | null; hasAudio: boolean }> {
  // With no output named, ffmpeg prints what the file is and exits 1.
  const { stderr } = await runFfmpeg(READ(url), PROBE_TIMEOUT_MS)
  const probe = parseProbe(stderr)
  if (!probe) throw new Error(`[study] ffmpeg could not open the video: ${stderr.slice(-1000)}`)
  return probe
}

/**
 * The sound as 10-minute mono 32 kbps mp3 pieces, in order, and how many seconds were written. Silence fills any gap
 * at the start or inside the sound, so a second in the pieces is the same second in the video.
 */
export async function extractAudio(url: string, dir: string): Promise<{ pieces: string[]; seconds: number | null }> {
  const args = [
    ...READ(url),
    ...["-map", "0:a:0", "-af", "aresample=async=1:first_pts=0", "-ac", "1", "-ar", "16000"],
    ...["-c:a", "libmp3lame", "-b:a", "32k"],
    // A video that does not say how long it is cannot be refused first, so it is never read far past the limit.
    ...["-t", String(MAX_VIDEO_SECONDS + 5)],
    ...["-f", "segment", "-segment_time", String(PIECE_SECONDS), "-reset_timestamps", "1", join(dir, "%03d.mp3")],
  ]
  const stderr = await mustRun("take the sound", args, AUDIO_TIMEOUT_MS)
  const pieces = await outputs(dir, ".mp3")
  const tail = pieces.at(-1)
  if (tail && (await stat(tail)).size < MIN_PIECE_BYTES) pieces.pop()
  return {
    pieces,
    seconds: clock([...stderr.matchAll(/time=(\d+):(\d+):(\d+(?:\.\d+)?)/g)].at(-1)),
  }
}

/** One picture every 15 seconds, 640 px wide, in order: the first is second 0, the next second 15. */
export async function extractFrames(url: string, dir: string): Promise<string[]> {
  const args = [
    // Key frames only: decoding every frame of a long video would not fit in the task's time.
    ...["-skip_frame", "nokey", ...READ(url), "-map", "0:v:0"],
    // round=up: picture n is the last key frame at or before its second, never one from later in the video.
    ...["-vf", `fps=fps=1/${FRAME_SECONDS}:start_time=0:round=up,scale=640:-2`],
    ...["-c:v", "libwebp", "-quality", "75", "-f", "image2", join(dir, "%06d.webp")],
  ]
  await mustRun("take the pictures", args, FRAMES_TIMEOUT_MS)
  return outputs(dir, ".webp")
}

async function outputs(dir: string, ext: string): Promise<string[]> {
  return (await readdir(dir))
    .filter((f) => f.endsWith(ext))
    .sort()
    .map((f) => join(dir, f))
}
