// functions/src/study/speak.ts — text to speech: a script cut into pieces, and one piece spoken, measured and priced.
import { rm, writeFile } from "node:fs/promises"
import { OPENROUTER_BASE_URL } from "../ai/openrouter.js"
import { addCost } from "./ask-model.js"
import { askAudio, openRouterKey, type FailedTry } from "./ask-audio.js"
import { countWords } from "./output.js"
import { sourceHash } from "./run-write-up.js"
import { toFlac } from "./video-source.js"

/**
 * The one place the voice is chosen, with its price (OpenRouter, 2026-12-18: $9 per million audio tokens, 25 a second).
 * lib/study/audio-plan.ts holds the same price (its test compares the two).
 */
export const VOICE = { model: "google/gemini-3.8-flash-tts", name: "Sulafat", usdPerSecond: 0.0136 / 60 }

/** An answer stops at 16,384 tokens, about 11 minutes. The slowest chapter heard so far (111 words a minute) says this many in 9. */
export const PIECE_WORDS = 1_000
/** An answer this long was stopped there, so its last lines are missing. */
const CUT_OFF_SECONDS = 16_384 / 25 - 1

/** Node gives up at 5 minutes without an answer, whatever is asked for here. */
const REQUEST_TIMEOUT_MS = 290_000

export const speechCost = (seconds: number) => seconds * VOICE.usdPerSecond

export interface Piece {
  text: string
  words: number
}

/** Lines, in order, in pieces of at most PIECE_WORDS. A line is never cut. */
export function cutPieces(lines: string[]): Piece[] {
  const pieces: Piece[] = []
  for (const text of lines) {
    const words = countWords(text)
    const last = pieces.at(-1)
    if (last && last.words + words <= PIECE_WORDS) {
      last.text += `\n\n${text}`
      last.words += words
    } else pieces.push({ text, words })
  }
  return pieces
}

/** The same text in the same voice has the same hash, so it is never paid for twice. */
export const pieceHash = (text: string) => sourceHash([VOICE.model, VOICE.name, text])

/** The bill appears some seconds after the answer. */
export const COST_WAITS_MS = [500, 1_500, 3_000, 5_000, 8_000]

/** What a request cost, or null when OpenRouter does not say. Not stopped by the run's time limit: the money is spent. */
async function billedCost(generationId: string | null): Promise<number | null> {
  if (!generationId) return null
  for (const wait of COST_WAITS_MS) {
    await new Promise((resolve) => setTimeout(resolve, wait))
    try {
      const res = await fetch(`${OPENROUTER_BASE_URL}/generation?id=${encodeURIComponent(generationId)}`, {
        headers: { Authorization: `Bearer ${openRouterKey()}` },
        signal: AbortSignal.timeout(10_000),
      })
      const cost = res.ok ? ((await res.json()) as { data?: { total_cost?: unknown } }).data?.total_cost : null
      if (typeof cost === "number") return cost
    } catch {
      // Asked again after the next wait.
    }
  }
  console.warn("[study] OpenRouter did not say what a piece of speech cost; worked out instead")
  return null
}

/**
 * What was paid for speech that never arrived. A try with no headers has no name to look its bill up by: that one is
 * only logged, since it may not have been charged.
 */
async function lostCost(failed: FailedTry[], words: number): Promise<number> {
  const guess = speechCost((words / 120) * 60)
  let usd = 0
  for (const { generationId, refused } of failed) {
    if (generationId && !refused) usd += (await billedCost(generationId)) ?? guess
  }
  const silent = failed.filter((f) => !f.generationId && !f.refused).length
  if (silent) {
    console.error(
      `[study] ${silent} speech request(s) of ${words} words got no answer and may be charged, about $${(silent * guess).toFixed(5)}`,
    )
  }
  return usd
}

/** Speaks one piece into `flacPath`. Throws when it is empty, far too short or cut off, with what it cost all the same. */
export async function speakPiece(
  { text, words }: Piece,
  flacPath: string,
  signal: AbortSignal,
): Promise<{ seconds: number; costUsd: number }> {
  const failed: FailedTry[] = []
  const { wav, generationId } = await askAudio(
    "text-to-speech",
    "/audio/speech",
    { model: VOICE.model, voice: VOICE.name, input: text, response_format: "wav" },
    async (res) => ({ wav: Buffer.from(await res.arrayBuffer()), generationId: res.headers.get("x-generation-id") }),
    { signal, timeoutMs: REQUEST_TIMEOUT_MS, onFail: (f) => failed.push(f) },
  ).catch(async (err) => {
    throw addCost(err, await lostCost(failed, words))
  })
  // Until it is measured: 24,000 samples a second, 2 bytes each.
  let seconds = wav.length / 48_000
  let problem: unknown
  const wavPath = `${flacPath}.wav`
  try {
    await writeFile(wavPath, wav)
    seconds = await toFlac(wavPath, flacPath, signal)
    // A third of what reading it at a quick 180 words a minute takes.
    const short = seconds < ((words / 180) * 60) / 3
    if (short || seconds >= CUT_OFF_SECONDS) {
      problem = new Error(`[study] a piece of ${words} words came back as ${seconds} s of speech`)
    }
  } catch (err) {
    problem = err
  } finally {
    await rm(wavPath, { force: true })
  }
  const costUsd = ((await billedCost(generationId)) ?? speechCost(seconds)) + (await lostCost(failed, words))
  if (problem) throw addCost(problem, costUsd)
  return { seconds, costUsd }
}
