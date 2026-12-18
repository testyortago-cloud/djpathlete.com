// functions/src/study/read-video.ts — a video's first stage: what is said in it, as timed lines. Its pictures are the
// second stage (video-frames.ts), a task of its own, so each fits in the 30 minutes a task can run.
import { readFile, rm } from "node:fs/promises"
import { OPENROUTER_BASE_URL } from "../ai/openrouter.js"
import { countWords, savePagesJson, sourcePath, studyFileDir, type StudySegment } from "./output.js"
import { MIN_READABLE_WORDS, type StudyReader } from "./process-file.js"
import { extractAudio, isTooLong, PIECE_SECONDS, probeVideo, withStudyVideo, withWorkDir } from "./video-source.js"

export const TOO_LONG = "This video is over 4 hours. Cut it into parts, then add them."
export const NO_SPEECH = "We couldn't hear any speech in this video."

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

async function transcribePiece(mp3: Buffer): Promise<unknown> {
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
    try {
      const res = await fetch(`${OPENROUTER_BASE_URL}/audio/transcriptions`, {
        method: "POST",
        headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
        body,
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      })
      if (res.ok) return await res.json()
      const detail = (await res.text().catch(() => "")).slice(0, 500)
      // `status` is what studyFailureReason looks at: 402 is the empty balance.
      failure = Object.assign(new Error(`speech-to-text answered ${res.status}: ${detail}`), { status: res.status })
      if (res.status < 500 && res.status !== 429) attempt = ATTEMPTS
    } catch (err) {
      failure = err as Error
    }
    if (attempt >= ATTEMPTS) throw failure
    // One more try, so a blip on piece 20 does not throw away the 19 already paid for.
    console.warn("[study] speech-to-text failed once, trying again", failure.message)
  }
}

export const readVideo: StudyReader = async ({ file }) =>
  withWorkDir((work) =>
    withStudyVideo(sourcePath(file), async (url) => {
      const probe = await probeVideo(url)
      if (probe.seconds !== null && isTooLong(probe.seconds)) {
        return { words: 0, durationSeconds: probe.seconds, unreadableReason: TOO_LONG }
      }

      const audio = probe.hasAudio ? await extractAudio(url, work) : { pieces: [], seconds: 0 }
      const heard = audio.seconds ?? probe.seconds ?? audio.pieces.length * PIECE_SECONDS
      const durationSeconds = probe.seconds ?? heard
      if (isTooLong(durationSeconds)) return { words: 0, durationSeconds, unreadableReason: TOO_LONG }

      const segments: StudySegment[] = []
      for (const [i, piece] of audio.pieces.entries()) {
        segments.push(...parseSpeech(await transcribePiece(await readFile(piece)), i))
        await rm(piece, { force: true })
      }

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
    }),
  )
