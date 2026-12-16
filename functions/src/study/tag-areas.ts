// functions/src/study/tag-areas.ts — Haiku tags each passage with 0 to 3 body areas. OpenRouter only, same call
// shape as read-image.ts. A bad tag never fails a file: unknown codes are dropped, and a missing or garbled answer
// means no tags for that batch. A failed CALL (a 402, a network error) does throw, so an empty balance is reported.
import { MODEL_HAIKU } from "../ai/anthropic.js"
import { getOpenRouterClient, toOpenRouterModel } from "../ai/openrouter.js"
import { STUDY_BODY_AREA_CODES, type StudyBodyArea } from "./body-areas.js"

/**
 * Passages per call. A passage is at most 400 words (chunk.ts), so a batch is about 20 x 550 = 11k prompt tokens,
 * well under 100k.
 */
export const TAG_BATCH_SIZE = 20
export const MAX_AREAS_PER_PASSAGE = 3

/** Same Haiku 5.5 list price as read-image.ts, used only when the response carries no cost. */
const USD_PER_INPUT_TOKEN = 0.1 / 1_000_000
const USD_PER_OUTPUT_TOKEN = 0.5 / 1_000_000

const AREA_LIST = `knee: knee
ankle: ankle and foot
hamstring: hamstring and thigh
hip: hip and groin
back: lower back
shoulder: shoulder
elbow: elbow, wrist and hand
neck: neck and upper back`

const prompt = (
  texts: string[],
) => `Tag each numbered passage from a sports-rehab course with the body areas it is mainly about.
Use only these codes:
${AREA_LIST}
Give 0 to 3 codes per passage. Give none when the passage is not about a body area.
Answer with strict JSON only, no markdown: an object from passage number to an array of codes, e.g. {"0":["knee"],"1":[]}.

${texts.map((t, i) => `<passage n="${i}">\n${t}\n</passage>`).join("\n")}`

const KNOWN = new Set<string>(STUDY_BODY_AREA_CODES)

/** The answer for one batch, or null when it cannot be read as the JSON object asked for. */
function parse(content: string): Record<string, unknown> | null {
  const start = content.indexOf("{")
  const end = content.lastIndexOf("}")
  if (start === -1 || end < start) return null
  try {
    const v = JSON.parse(content.slice(start, end + 1))
    return v && typeof v === "object" && !Array.isArray(v) ? (v as Record<string, unknown>) : null
  } catch {
    return null
  }
}

function clean(value: unknown): StudyBodyArea[] {
  if (!Array.isArray(value)) return []
  const codes = value
    .map((c) => (typeof c === "string" ? c.trim().toLowerCase() : c))
    .filter((c): c is StudyBodyArea => typeof c === "string" && KNOWN.has(c))
  return [...new Set(codes)].slice(0, MAX_AREAS_PER_PASSAGE)
}

export async function tagBodyAreas(texts: string[]): Promise<{ areas: StudyBodyArea[][]; costUsd: number }> {
  const model = toOpenRouterModel(MODEL_HAIKU)
  const areas: StudyBodyArea[][] = []
  let costUsd = 0
  for (let i = 0; i < texts.length; i += TAG_BATCH_SIZE) {
    const batch = texts.slice(i, i + TAG_BATCH_SIZE)
    const body = {
      model,
      max_tokens: 1000,
      // As in read-image.ts: without this Haiku spends its budget on hidden reasoning.
      reasoning: { enabled: false },
      messages: [{ role: "user", content: prompt(batch) }],
    }
    const res = await getOpenRouterClient().chat.completions.create(body as never)
    const usage = (res.usage ?? {}) as { prompt_tokens?: number; completion_tokens?: number; cost?: number }
    costUsd +=
      typeof usage.cost === "number"
        ? usage.cost
        : (usage.prompt_tokens ?? 0) * USD_PER_INPUT_TOKEN + (usage.completion_tokens ?? 0) * USD_PER_OUTPUT_TOKEN
    const parsed = parse(res.choices?.[0]?.message?.content ?? "")
    if (!parsed) console.warn(`[study] body-area answer for passages ${i}-${i + batch.length - 1} was not JSON`)
    batch.forEach((_, j) => areas.push(clean(parsed?.[String(j)])))
  }
  return { areas, costUsd }
}
