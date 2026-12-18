// lib/study/video-upload.ts — sending a big file to Storage in pieces, so a dropped connection carries on instead of
// starting again. Runs in the browser. The route answers with a resumable session (files/upload-url); the session
// itself remembers how much it has, and is asked after every failure.
import type { UploadProgressEvent } from "@/lib/firebase-client-upload"

/** Storage wants every piece but the last to be a multiple of 256 KB. */
export const CHUNK_BYTES = 8 * 1024 * 1024
/** How long to keep trying with nothing new getting through. */
const GIVE_UP_MS = 10 * 60_000
const MAX_WAIT_MS = 30_000
/** A connection can die without an error: no byte moving for this long counts as one. */
const STALL_MS = 60_000

export const UPLOAD_STOPPED = "The upload stopped. Check your connection, then add the file again."

/** The piece starting at `offset`: bytes [start, end) and the Content-Range that names them. */
export function chunkAt(offset: number, total: number): { start: number; end: number; contentRange: string } {
  const end = Math.min(offset + CHUNK_BYTES, total)
  return { start: offset, end, contentRange: `bytes ${offset}-${end - 1}/${total}` }
}

/** Where to carry on, from a 308 answer's Range ("bytes=0-8388607" → 8388608). No Range: nothing has arrived. */
export function nextOffset(range: string | null): number {
  const last = /^bytes=0-(\d+)$/.exec(range?.trim() ?? "")?.[1]
  return last === undefined ? 0 : Number(last) + 1
}

export type PutAnswer = { status: number; range: string | null }
export type Put = (
  url: string,
  body: Blob | null,
  contentRange: string,
  onSent?: (bytes: number) => void,
) => Promise<PutAnswer>

const xhrPut: Put = (url, body, contentRange, onSent) =>
  new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest()
    let stall: ReturnType<typeof setTimeout>
    const alive = () => {
      clearTimeout(stall)
      stall = setTimeout(() => xhr.abort(), STALL_MS)
    }
    xhr.open("PUT", url)
    xhr.setRequestHeader("Content-Range", contentRange)
    xhr.upload.onprogress = (e) => {
      alive()
      onSent?.(e.loaded)
    }
    xhr.onloadend = () => clearTimeout(stall)
    xhr.onload = () => resolve({ status: xhr.status, range: xhr.getResponseHeader("Range") })
    xhr.onerror = () => reject(new TypeError("Network error during upload"))
    xhr.onabort = () => reject(new TypeError("Upload stalled"))
    alive()
    xhr.send(body)
  })

const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms))
const backoff = (tries: number) => Math.min(1000 * 2 ** tries, MAX_WAIT_MS)

export async function uploadResumable(
  sessionUrl: string,
  file: Blob,
  onProgress?: (event: UploadProgressEvent) => void,
  { put = xhrPut, sleep = wait, now = Date.now }: { put?: Put; sleep?: typeof wait; now?: () => number } = {},
): Promise<void> {
  const total = file.size
  const report = (loaded: number) =>
    onProgress?.({ loaded, total, percent: Math.min(100, Math.round((loaded / total) * 100)) })

  let offset = 0
  let furthest = 0
  let ask = false // after a failure: ask the session how much it has before sending more
  let rangeHidden = false // the browser may not be allowed to read Range; the session has what it said yes to
  let tries = 0
  let stuckSince: number | null = null

  // Storage may keep part of a piece that broke, so getting further counts wherever it is learned.
  const carryOnFrom = (next: number) => {
    offset = next
    if (next <= furthest) return
    furthest = next
    tries = 0
    stuckSince = null
  }

  for (;;) {
    try {
      const chunk = chunkAt(offset, total)
      const answer = ask
        ? await put(sessionUrl, null, `bytes */${total}`)
        : await put(sessionUrl, file.slice(chunk.start, chunk.end), chunk.contentRange, (sent) => report(offset + sent))
      if (answer.status === 200 || answer.status === 201) return report(total)

      if (answer.status === 308) {
        if (ask) {
          if (answer.range !== null || !rangeHidden) carryOnFrom(nextOffset(answer.range))
          ask = false
          continue
        }
        // Once bytes are in, Storage always sends Range with a 308, so none here means it cannot be read.
        rangeHidden = answer.range === null
        const next = rangeHidden ? chunk.end : nextOffset(answer.range)
        if (next > offset) {
          carryOnFrom(next)
          report(offset)
          continue
        }
        // Nothing of that piece was kept: wait like any other failure, or this would spin.
      } else if (answer.status < 500 && answer.status !== 408 && answer.status !== 429) {
        throw new Error(UPLOAD_STOPPED) // the session is gone or refused this; trying again cannot help
      }
    } catch (err) {
      if (!(err instanceof TypeError)) throw err
    }
    stuckSince ??= now()
    if (now() - stuckSince >= GIVE_UP_MS) throw new Error(UPLOAD_STOPPED)
    await sleep(backoff(tries++))
    ask = true
  }
}

const CONFIRM_GIVE_UP_MS = 2 * 60_000

/**
 * Calls `fn` until it gets a real answer, for up to 2 minutes: again when the network fails (fetch throws a TypeError)
 * or the server does (5xx, 408, 429). Any other answer is passed straight on.
 */
export async function retryWhileDown<T>(
  fn: () => Promise<T>,
  { sleep = wait, now = Date.now }: { sleep?: typeof wait; now?: () => number } = {},
): Promise<T> {
  const started = now()
  for (let tries = 0; ; tries++) {
    try {
      return await fn()
    } catch (err) {
      const status = (err as { status?: number }).status ?? 0 // studyApi puts it there
      const down = err instanceof TypeError || status >= 500 || status === 408 || status === 429
      if (!down || now() - started >= CONFIRM_GIVE_UP_MS) throw err
      await sleep(backoff(tries))
    }
  }
}

/** How long a video is, read by the browser from its header. Null when the browser can't tell. */
export function readVideoSeconds(file: File): Promise<number | null> {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file)
    const video = document.createElement("video")
    const done = (seconds: number | null) => {
      clearTimeout(timer)
      video.removeAttribute("src")
      URL.revokeObjectURL(url)
      resolve(seconds)
    }
    // Some formats never answer. The length is checked again when the video is read.
    const timer = setTimeout(() => done(null), 10_000)
    video.preload = "metadata"
    video.onloadedmetadata = () => done(Number.isFinite(video.duration) ? video.duration : null)
    video.onerror = () => done(null)
    video.src = url
  })
}
