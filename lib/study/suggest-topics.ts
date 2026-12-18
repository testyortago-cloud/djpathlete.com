// lib/study/suggest-topics.ts — reads a business's passages, one body area at a time, and asks Haiku which topics a coach
// would look up in them. OpenRouter only, with no Anthropic fallback, which would hide an empty balance. Server only.
// Saves nothing: the route does that.
import { MODEL_HAIKU } from "@/lib/ai/models"
import { getOpenRouterClient, toOpenRouterModel } from "@/lib/ai/openrouter"
import type { TopicPassage } from "@/lib/db/study-chunks"
import { STUDY_BODY_AREA_CODES, bodyAreaLabel, type StudyBodyArea } from "@/lib/study/body-areas"
import { PRICES_PER_MILLION, TOKENS_PER_WORD, costLabel } from "@/lib/study/estimate"
import { isPaymentRequired } from "@/lib/study/failure-reason"
import { TOPIC_TITLE_MAX, cleanTitle, titleKey } from "@/lib/study/topics"

const MAX_PASSAGES = 300
const MAX_WORDS = 80
const MAX_TOPICS = 12
const CALLS_AT_ONCE = 3
/** A group smaller than this can back a topic with one passage; any other needs two. */
const SMALL_GROUP = 6
/** Nine groups, three at once, each stopped after this long: 225 s at most, inside the route's 300. */
const CALL_MS = 75_000

export interface TopicGroup {
  /** Null for the passages about no one body area. */
  area: StudyBodyArea | null
  passages: { course_id: string; text: string }[]
}
export interface SuggestedTopic {
  title: string
  body_area: StudyBodyArea | null
  course_ids: string[]
}

/** At most MAX_PASSAGES: an even share for each course, what a small one leaves going to the others. */
function spread(passages: TopicPassage[]): TopicPassage[] {
  const courses = new Map<string, TopicPassage[]>()
  for (const p of passages) {
    const own = courses.get(p.course_id)
    if (own) own.push(p)
    else courses.set(p.course_id, [p])
  }
  const smallestFirst = [...courses.values()].sort((a, b) => a.length - b.length)
  let left = MAX_PASSAGES
  return smallestFirst.flatMap((own, i) => {
    const take = Math.min(own.length, Math.floor(left / (smallestFirst.length - i)))
    left -= take
    // Evenly from the course's start to its end, not its first files only.
    return Array.from({ length: take }, (_, n) => own[Math.floor((n * own.length) / take)])
  })
}

/** What each call will read: one group an area that has passages. A passage about two areas is in both. */
export function groupForTopics(passages: TopicPassage[]): TopicGroup[] {
  const inOrder = [...passages].sort(
    (a, b) => Number(a.file_id > b.file_id) - Number(a.file_id < b.file_id) || a.position - b.position,
  )
  return [...STUDY_BODY_AREA_CODES, null]
    .map((area) => ({
      area,
      passages: spread(inOrder.filter((p) => (area ? p.body_areas.includes(area) : p.body_areas.length === 0))).map(
        ({ course_id, text }) => ({ course_id, text: text.split(/\s+/).filter(Boolean).slice(0, MAX_WORDS).join(" ") }),
      ),
    }))
    .filter((g) => g.passages.length > 0)
}

const prompt = ({ area, passages }: TopicGroup, existing: string[]) =>
  `You list the topics that a sports-rehab coach's own courses cover, so that the coach can look them up later.
Below are numbered passages from those courses. ${area ? `They are about: ${bodyAreaLabel(area)}.` : "They are not about one body area."}

List 3 to ${MAX_TOPICS} topics.
- A topic is an injury, a condition, a test or a method that a coach would look up.
- Name it in 2 to 6 words, in the passages' own words.
- Never name a file, a course or a person, and never give only a body part.
- With each topic, give the numbers of all the passages that are about it. Leave out a topic that only one passage mentions.
- Do not list a topic twice under two names, and do not list one that the coach already has: ${JSON.stringify(existing)}.
Answer with strict JSON only, no markdown: {"topics":[{"title":"...","passages":[1,2]}]}

${passages.map((p, i) => `[${i + 1}] ${p.text}`).join("\n")}`

/** Tokens of the instructions, and those allowed for an answer: 12 topics with many numbers each. */
const PROMPT_TOKENS = 400
const ANSWER_TOKENS = 1_500
/** The brackets and the number in front of a passage. */
const TOKENS_PER_NUMBER = 4

export function estimateTopics(groups: TopicGroup[], existing: string[]): { usd: number; label: string } {
  const words = (text: string) => text.split(" ").length
  const titleWords = existing.reduce((n, t) => n + words(t), 0)
  const input = groups.reduce(
    (n, g) =>
      n +
      PROMPT_TOKENS +
      titleWords * TOKENS_PER_WORD +
      g.passages.reduce((m, p) => m + words(p.text) * TOKENS_PER_WORD + TOKENS_PER_NUMBER, 0),
    0,
  )
  const { haiku } = PRICES_PER_MILLION
  const usd = (input * haiku.input + groups.length * ANSWER_TOKENS * haiku.output) / 1_000_000
  return { usd, label: costLabel(usd) }
}

interface ModelReply {
  usage?: { prompt_tokens?: number; completion_tokens?: number; cost?: number } | null
  choices?: { message?: { content?: string | null }; error?: ProviderError }[]
  error?: ProviderError
}
type ProviderError = { code?: number | string }

/** The list in a model's answer, or null when there is none to read. */
function topicsIn(content: string): unknown[] | null {
  try {
    const { topics } = JSON.parse(content.slice(content.indexOf("{"), content.lastIndexOf("}") + 1))
    return Array.isArray(topics) ? topics : null
  } catch {
    return null
  }
}

/** The topics the group's own passages back up. The courses come from those passages, never from the model. */
function backedUp(answered: unknown[], { area, passages }: TopicGroup): SuggestedTopic[] {
  const needed = passages.length < SMALL_GROUP ? 1 : 2
  return answered
    .flatMap((t) => {
      const { title, passages: numbers } = (t ?? {}) as { title?: unknown; passages?: unknown }
      if (typeof title !== "string" || !Array.isArray(numbers)) return []
      const clean = cleanTitle(title)
      if (!clean || clean.length > TOPIC_TITLE_MAX) return []
      // Any number that is not a whole one in the list finds no passage.
      const cited = [...new Set(numbers)].flatMap((n) => (typeof n === "number" && passages[n - 1]) || [])
      if (cited.length < needed) return []
      return [{ title: clean, body_area: area, course_ids: [...new Set(cited.map((p) => p.course_id))] }]
    })
    .slice(0, MAX_TOPICS)
}

/** One call. Never throws: `topics` is null when it failed or could not be read. */
async function askGroup(
  group: TopicGroup,
  existing: string[],
): Promise<{ topics: SuggestedTopic[] | null; costUsd: number; balanceEmpty: boolean }> {
  const area = group.area ?? "general"
  let costUsd = 0
  try {
    const body = {
      model: toOpenRouterModel(MODEL_HAIKU),
      max_tokens: 4000,
      // Without this Haiku spends its budget on hidden reasoning.
      reasoning: { enabled: false },
      messages: [{ role: "user", content: prompt(group, existing) }],
    }
    const signal = AbortSignal.timeout(CALL_MS)
    const res = (await getOpenRouterClient().chat.completions.create(body as never, { signal })) as ModelReply
    const { haiku } = PRICES_PER_MILLION
    costUsd =
      res.usage?.cost ??
      ((res.usage?.prompt_tokens ?? 0) * haiku.input + (res.usage?.completion_tokens ?? 0) * haiku.output) / 1_000_000
    // OpenRouter can answer HTTP 200 with the provider's failure inside. That is a failed call, not an empty answer.
    const error = res.error ?? res.choices?.[0]?.error
    if (error) throw Object.assign(new Error("the provider failed"), { status: error.code })
    const answered = topicsIn(res.choices?.[0]?.message?.content ?? "")
    if (!answered) console.warn(`[study] topics for ${area}: the answer was not JSON`)
    const topics = answered && backedUp(answered, group)
    console.log(`[study] topics for ${area}: ${topics?.length ?? 0} of ${answered?.length ?? 0} kept`)
    return { topics, costUsd, balanceEmpty: false }
  } catch (err) {
    // Not the message: a provider's can repeat what was sent to it.
    const { status, name } = err as { status?: unknown; name?: unknown }
    console.warn(`[study] topics for ${area}: the call failed (${String(status ?? name)})`)
    return { topics: null, costUsd, balanceEmpty: isPaymentRequired(err) }
  }
}

/**
 * `existing` is every title the business has, the removed ones too: none of them is suggested again. A group that fails
 * does not lose the others; its area is in `failedAreas`. Once the balance is empty no further call is made.
 */
export async function suggestTopics(
  groups: TopicGroup[],
  existing: string[],
): Promise<{
  topics: SuggestedTopic[]
  failedAreas: (StudyBodyArea | null)[]
  balanceEmpty: boolean
  costUsd: number
}> {
  const found: (SuggestedTopic[] | null)[] = groups.map(() => null)
  let costUsd = 0
  let balanceEmpty = false
  const queue = groups.entries()
  const work = async () => {
    for (const [i, group] of queue) {
      if (balanceEmpty) return
      const answer = await askGroup(group, existing)
      found[i] = answer.topics
      costUsd += answer.costUsd
      balanceEmpty ||= answer.balanceEmpty
    }
  }
  await Promise.all(Array.from({ length: CALLS_AT_ONCE }, work))

  // In the groups' order, whichever answered first: the first group to name a topic has it.
  const seen = new Set(existing.map(titleKey))
  const topics = found.flat().filter((t): t is SuggestedTopic => {
    if (!t || seen.has(titleKey(t.title))) return false
    seen.add(titleKey(t.title))
    return true
  })
  return { topics, failedAreas: groups.filter((_, i) => !found[i]).map((g) => g.area), balanceEmpty, costUsd }
}
