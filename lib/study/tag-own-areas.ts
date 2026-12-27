// GENERATED from functions/src/study/tag-own-areas.ts by scripts/gen-study-twins.mjs: do not edit, change the original.
// functions/src/study/tag-own-areas.ts — which passages are about the body areas that the coach added himself. Used when a
// file is read (index-file.ts), and, as the copy in lib/study, when he adds an area to files that are read already
// (app/api/admin/study/areas/route.ts). One prompt for both, so that an area holds the same whichever came first.
//
// The wording is measured (scripts/study-measure-areas.ts, 27 December 2026). Asked about one area alone, Haiku put half
// of a shoulder course under "Rib cage". It needs the eight fixed areas beside it, to have somewhere else to put a
// passage, and it does better when it first says what a passage is about.
import { MODEL_HAIKU } from "@/lib/ai/models"
import { toOpenRouterModel } from "@/lib/ai/openrouter"
import { addCost, askStudyModel, HAIKU_PRICE, insideBlock, parseJsonObject, SHORT_TRY_MS } from "@/lib/study/ask-model"

export const OWN_AREA_BATCH = 10
export const OWN_AREA_CALLS_AT_ONCE = 8

const FIXED = [
  "Knee",
  "Ankle and foot",
  "Hamstring and thigh",
  "Hip and groin",
  "Lower back",
  "Shoulder",
  "Elbow, wrist and hand",
  "Neck and upper back",
]
/** A to H are the fixed ones. The coach's own come after them: 18 fit, and he can have 12. */
const letter = (i: number) => String.fromCharCode(65 + i)
const letterOfOwn = (i: number) => letter(FIXED.length + i)

const prompt = (labels: string[], texts: string[]) =>
  `Sort numbered passages from a sports-rehab coach's courses under these body areas:
${[...FIXED, ...labels.map(insideBlock)].map((label, i) => `${letter(i)}: ${label}`).join("\n")}
A passage belongs to an area when a coach who opens that area's page would want to find it there: it teaches about a muscle, bone or joint of the area, or about an injury, test or exercise of it. A passage that is about another part of the body and only names the area does not belong. Give each passage the areas that fit it, best first, three at most, or none.
For each passage first say in 2 to 6 words which muscles, joints or subject it is about, then give the letters.
Answer with strict JSON only, no markdown: {"1":{"about":"knee pain in runners","fits":["A"]},"2":{"about":"how to plan a season","fits":[]}}.

${texts.map((t, i) => `<passage n="${i + 1}">\n${insideBlock(t)}\n</passage>`).join("\n")}`

/**
 * For each label, the places in `texts` of the passages about it. `unread` is how many passages got no answer that can be
 * read, after two tries: the caller says what that means. A failed call throws, with what was spent.
 */
export async function tagOwnAreas(
  texts: string[],
  labels: string[],
  signal?: AbortSignal,
): Promise<{ found: number[][]; unread: number; costUsd: number }> {
  const model = toOpenRouterModel(MODEL_HAIKU)
  const found: number[][] = labels.map(() => [])
  let unread = 0
  let costUsd = 0
  let failure: unknown

  async function askBatch(from: number) {
    const batch = texts.slice(from, from + OWN_AREA_BATCH)
    const body = {
      model,
      max_tokens: 1000,
      // As in read-image.ts: without this Haiku spends its budget on hidden reasoning.
      reasoning: { enabled: false },
      messages: [{ role: "user", content: prompt(labels, batch) }],
    }
    for (let tries = 0; tries < 2; tries++) {
      const answer = await askStudyModel(body, HAIKU_PRICE, signal, SHORT_TRY_MS, true)
      costUsd += answer.costUsd
      const parsed = parseJsonObject(answer.content)
      if (!parsed) continue
      batch.forEach((_, i) => {
        const fits = (parsed[String(i + 1)] as { fits?: unknown } | null | undefined)?.fits
        if (Array.isArray(fits)) {
          labels.forEach((_, own) => {
            if (fits.includes(letterOfOwn(own))) found[own].push(from + i)
          })
        }
      })
      return
    }
    unread += batch.length
  }

  const starts = Array.from({ length: Math.ceil(texts.length / OWN_AREA_BATCH) }, (_, i) => i * OWN_AREA_BATCH).values()
  const work = async () => {
    for (const from of starts) {
      if (failure) return
      try {
        await askBatch(from)
      } catch (err) {
        failure ??= err
      }
    }
  }
  await Promise.all(Array.from({ length: OWN_AREA_CALLS_AT_ONCE }, work))
  if (failure) throw addCost(failure, costUsd)
  if (unread) console.warn(`[study] no readable answer about the coach's own areas for ${unread} passages`)
  return { found: found.map((places) => places.sort((a, b) => a - b)), unread, costUsd }
}
