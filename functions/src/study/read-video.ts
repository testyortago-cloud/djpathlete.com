// functions/src/study/read-video.ts — a video's first stage: what is said in it, as timed lines. Its pictures are the
// second stage (video-frames.ts), a task of its own, so each fits in the 30 minutes a task can run.
import { readFile, rm } from "node:fs/promises"
import { OPENROUTER_BASE_URL } from "../ai/openrouter.js"
import { TASK_TRIGGER_BUDGET_MS } from "../lib/generation-budget.js"
import { StudyReadError } from "./failure-reason.js"
import { countWords, savePagesJson, sourcePath, studyFileDir, type StudySegment } from "./output.js"
import { MIN_READABLE_WORDS, type StudyFileRow, type StudyReader } from "./process-file.js"
import { extractAudio, isTooLong, PIECE_SECONDS, probeVideo, withStudyVideo, withWorkDir } from "./video-source.js"

export const TOO_LONG = "This video is over 4 hours. Cut it into parts, then add them."
export const NO_SPEECH = "We couldn't hear any speech in this video."
export const TOOK_TOO_LONG = "This video took too long to read. Cut it into shorter parts, then add them."

/**
 * From the start of the task, when this stage stops whatever it is doing: 25 of the task's 30 minutes. The last 5 are
 * for saving the lines and cutting them into passages. Past 30 the task is killed and can say nothing.
 */
const BUDGET_MS = TASK_TRIGGER_BUDGET_MS
/** Pieces sent at once. One after another, a 4-hour video's 24 pieces alone could take 24 minutes. */
const AT_ONCE = 3

/**
 * The one place the speech model is chosen, with its price (OpenRouter, 2026-12-15; the answer carries no cost).
 * If it spells anatomy terms wrong, switch to { model: "elevenlabs/scribe-v2", usdPerSecond: 0.22 / 3600 }, and
 * check on one clip first that its answer has the same `segments`.
 */
export const SPEECH = { model: "openai/whisper-large-v3", usdPerSecond: 0.0000075 }

/** The provider stops at about 60 seconds; past this the request is lost. */
const REQUEST_TIMEOUT_MS = 120_000
const ATTEMPTS = 2

export const speechCost = (seconds: number) => seconds * SPEECH.usdPerSecond

const toHundredths = (n: number) => Math.round(n * 100) / 100

/** One piece's answer as lines of the whole video: every time is moved on by where the piece starts. */
export function parseSpeech(answer: unknown, pieceIndex: number): StudySegment[] {
  const { segments, text } = (answer ?? {}) as { segments?: unknown; text?: unknown }
  if (!Array.isArray(segments)) {
    // Words with no times cannot be placed in the video. Failing is honest; dropping them would not be.
    if (typeof text === "string" && text.trim()) throw new Error("[study] speech-to-text answered without times")
    return []
  }
  const offset = pieceIndex * PIECE_SECONDS
  return (segments as { start?: unknown; end?: unknown; text?: unknown }[])
    .map((s) => ({
      start: toHundredths(offset + Number(s.start)),
      end: toHundredths(offset + Number(s.end)),
      text: String(s.text ?? "").trim(),
    }))
    .filter((s) => s.text && Number.isFinite(s.start) && Number.isFinite(s.end))
}

async function transcribePiece(mp3: Buffer, signal: AbortSignal, onSend: () => void): Promise<unknown> {
  const key = process.env.OPENROUTER_API_KEY
  if (!key) throw new Error("OPENROUTER_API_KEY is not set")
  const body = JSON.stringify({
    model: SPEECH.model,
    input_audio: { data: mp3.toString("base64"), format: "mp3" },
    response_format: "verbose_json",
    timestamp_granularities: ["segment"],
  })
  for (let attempt = 1; ; attempt++) {
    let failure: Error
    signal.throwIfAborted()
    onSend()
    try {
      const res = await fetch(`${OPENROUTER_BASE_URL}/audio/transcriptions`, {
        method: "POST",
        headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
        body,
        signal: AbortSignal.any([signal, AbortSignal.timeout(REQUEST_TIMEOUT_MS)]),
      })
      if (res.ok) return await res.json()
      const detail = (await res.text().catch(() => "")).slice(0, 500)
      // `status` is what studyFailureReason looks at: 402 is the empty balance.
      failure = Object.assign(new Error(`speech-to-text answered ${res.status}: ${detail}`), { status: res.status })
      if (res.status < 500 && res.status !== 429) attempt = ATTEMPTS
    } catch (err) {
      failure = err as Error
    }
    if (attempt >= ATTEMPTS || signal.aborted) throw failure
    // One more try, so a blip on piece 20 does not throw away the 19 already paid for.
    console.warn("[study] speech-to-text failed once, trying again", failure.message)
  }
}

/**
 * Every piece's lines, in the order of the video, sending AT_ONCE at a time. The first failure, or `deadline`, stops
 * everything: no further piece is started and those in flight are dropped, since the file fails either way.
 */
async function transcribeAll(pieces: string[], heard: number, deadline: AbortSignal): Promise<StudySegment[]> {
  const lines: StudySegment[][] = []
  const failed = new AbortController()
  const signal = AbortSignal.any([deadline, failed.signal])
  let next = 0
  let sent = 0
  let answered = 0
  let paidSeconds = 0
  let failure: unknown

  const worker = async () => {
    while (next < pieces.length && !signal.aborted) {
      const i = next++
      try {
        const answer = await transcribePiece(await readFile(pieces[i]), signal, () => sent++)
        answered++
        paidSeconds += Math.max(0, Math.min(PIECE_SECONDS, heard - i * PIECE_SECONDS))
        lines[i] = parseSpeech(answer, i)
        await rm(pieces[i], { force: true })
      } catch (err) {
        failure ??= err
        failed.abort()
      }
    }
  }
  await Promise.all(Array.from({ length: AT_ONCE }, worker))

  if (failure || signal.aborted) {
    console.error(
      `[study] speech-to-text stopped: ${answered} of ${pieces.length} piece(s) paid for, ` +
        `$${speechCost(paidSeconds).toFixed(5)}; ${sent - answered} more request(s) got no answer and may be charged`,
    )
    throw failure ?? deadline.reason
  }
  return lines.flat()
}

export const readVideo: StudyReader = async ({ file, startedAt = Date.now() }) => {
  const deadline = AbortSignal.timeout(Math.max(0, startedAt + BUDGET_MS - Date.now()))
  try {
    return await withWorkDir((work) => readWithin(deadline, file, work))
  } catch (err) {
    if (!deadline.aborted) throw err
    console.error(`[study] video ${file.id} stopped at its time limit`, err)
    throw new StudyReadError(TOOK_TOO_LONG)
  }
}

async function readWithin(deadline: AbortSignal, file: StudyFileRow, work: string): ReturnType<StudyReader> {
  // Only the sound is taken in here. A video that could not be read to its end throws before any speech is paid for.
  const { probe, audio } = await withStudyVideo(sourcePath(file), async (url) => {
    const probe = await probeVideo(url, { signal: deadline })
    const refused = probe.seconds !== null && isTooLong(probe.seconds)
    return {
      probe,
      audio:
        probe.hasAudio && !refused
          ? await extractAudio(url, work, { signal: deadline })
          : { pieces: [] as string[], seconds: 0 },
    }
  })
  const heard = audio.seconds ?? probe.seconds ?? audio.pieces.length * PIECE_SECONDS
  const durationSeconds = probe.seconds ?? heard
  if (isTooLong(durationSeconds)) return { words: 0, durationSeconds, unreadableReason: TOO_LONG }

  const segments = await transcribeAll(audio.pieces, heard, deadline)

  // Written even when almost nothing was heard, so an earlier reading never outlives this one.
  await savePagesJson(studyFileDir(file), {
    version: 1,
    fileId: file.id,
    kind: "video",
    pages: [],
    segments,
    costUsd: audio.pieces.length ? speechCost(heard) : 0,
    model: audio.pieces.length ? SPEECH.model : null,
  })
  const words = segments.reduce((sum, s) => sum + countWords(s.text), 0)
  return {
    words,
    pageCount: null,
    durationSeconds,
    ...(words < MIN_READABLE_WORDS ? { unreadableReason: NO_SPEECH } : {}),
  }
}
