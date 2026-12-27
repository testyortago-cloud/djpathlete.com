// lib/study/tag-area.ts — what it costs to look for a new body area in everything that is read already, and how long it
// may take. The asking is tagOwnAreas (a copy of functions/src/study/tag-own-areas.ts).
import { PRICES_PER_MILLION, TOKENS_PER_WORD, costLabel } from "@/lib/study/estimate"
import { OWN_AREA_BATCH } from "@/lib/study/tag-own-areas"

/** The route's maxDuration leaves room for it (tested). */
// ponytail: inside one request, so about 8,000 passages is the most it gets through (10 in a call of 2 to 3 s, 8 calls at
// once). Move it to functions/, like the write-ups, when a business has that many.
export const TAG_LIMIT_MS = 270_000

/** The instructions, the most names of areas, and for each passage its tags and what is said about it. */
const PROMPT_TOKENS = 500
const TOKENS_PER_PASSAGE = { read: 20, answered: 40 }

export function estimateArea(texts: string[]): { usd: number; label: string } {
  const words = texts.reduce((n, t) => n + t.split(/\s+/).length, 0)
  const { input, output } = PRICES_PER_MILLION.haiku
  const read =
    words * TOKENS_PER_WORD +
    texts.length * TOKENS_PER_PASSAGE.read +
    Math.ceil(texts.length / OWN_AREA_BATCH) * PROMPT_TOKENS
  const usd = (read * input + texts.length * TOKENS_PER_PASSAGE.answered * output) / 1_000_000
  return { usd, label: costLabel(usd) }
}
