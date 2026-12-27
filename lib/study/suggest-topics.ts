// lib/study/suggest-topics.ts — reads a business's passages, one body area at a time, and asks Haiku which topics a coach
// would look up in them; then one Sonnet call tidies the whole list. OpenRouter only, with no Anthropic fallback, which would hide an empty balance. Server only.
// Saves nothing: the route does that.
import { MODEL_HAIKU, MODEL_SONNET } from "@/lib/ai/models"
import { getOpenRouterClient, toOpenRouterModel } from "@/lib/ai/openrouter"
import type { TopicPassage } from "@/lib/db/study-chunks"
import type { StudyTopic } from "@/lib/db/study-topics"
import { MAX_AREAS, type BodyArea, type StudyBodyArea } from "@/lib/study/body-areas"
import { PRICES_PER_MILLION, TOKENS_PER_WORD, costLabel } from "@/lib/study/estimate"
import { isPaymentRequired } from "@/lib/study/failure-reason"
import { GENERAL, topicAreaLabel, topicAreas } from "@/lib/study/topic-view"
import { TOPIC_TITLE_MAX, cleanTitle, titleKey } from "@/lib/study/topics"

const MAX_PASSAGES = 300
const MAX_WORDS = 80
const MAX_TOPICS = 12
const CALLS_AT_ONCE = 7
/** A group smaller than this can back a topic with one passage; any other needs two. */
const SMALL_GROUP = 10
/** A call is stopped after this long, and is not tried again. */
const CALL_MS = 60_000
const TIDY_MS = 90_000
/** The group of every area he can have and the one for no area, then the tidying. The route's maxDuration leaves room for it (tested). */
export const LONGEST_RUN_MS = Math.ceil((MAX_AREAS + 1) / CALLS_AT_ONCE) * CALL_MS + TIDY_MS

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

/** What the business has already, in any status. */
export type ExistingTopic = Pick<StudyTopic, "title" | "status">
/** A topic one group backs up, before the tidying. */
interface Candidate extends SuggestedTopic {
  passages: number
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
export function groupForTopics(passages: TopicPassage[], areas: readonly BodyArea[]): TopicGroup[] {
  const inOrder = [...passages].sort(
    (a, b) => Number(a.file_id > b.file_id) - Number(a.file_id < b.file_id) || a.position - b.position,
  )
  return topicAreas(areas)
    .map(({ area }) => ({
      area,
      passages: spread(inOrder.filter((p) => (area ? p.body_areas.includes(area) : p.body_areas.length === 0))).map(
        ({ course_id, text }) => ({ course_id, text: text.split(/\s+/).filter(Boolean).slice(0, MAX_WORDS).join(" ") }),
      ),
    }))
    .filter((g) => g.passages.length > 0)
}

/** How many of a group's passages must be about a topic. */
const neededIn = ({ passages }: TopicGroup) => (passages.length < SMALL_GROUP ? 1 : 2)

const areaPrompt = (group: TopicGroup, existing: ExistingTopic[], areas: readonly BodyArea[]) =>
  `You list the topics that a sports-rehab coach's own courses cover, so that the coach can look them up later.
Below are numbered passages from those courses. ${group.area ? `They are about: ${topicAreaLabel(group.area, areas)}.` : "They are not about one body area."}

List 3 to ${MAX_TOPICS} topics.
- A topic is an injury, a condition, a test or a method that a coach would look up.
- Name it in 2 to 6 words, in the passages' own words.
- Never name a file, a course or a person, and never give only a body part.
- With each topic, give the numbers of all the passages that are about it.${neededIn(group) > 1 ? " Leave out a topic that only one passage mentions." : ""}
- Do not list a topic twice under two names, and do not list one that the coach already has: ${JSON.stringify(existing.map((t) => t.title))}.
Answer with strict JSON only, no markdown: {"topics":[{"title":"...","passages":[1,2]}]}

${group.passages.map((p, i) => `[${i + 1}] ${p.text}`).join("\n")}`

const STATUS_WORDS: Record<StudyTopic["status"], string> = {
  kept: "kept",
  suggested: "suggested",
  dismissed: "removed",
}

const tidyPrompt = (candidates: Candidate[], existing: ExistingTopic[], areas: readonly BodyArea[]) =>
  `A sports-rehab coach keeps a list of topics to look up in their own courses. Below are numbered candidates for that list, found by reading the courses one body area at a time. Choose the ones that belong on it.

Leave out a candidate that is:
- only a body part, muscle, tendon, nerve or bone, with no injury, condition, test or method;
- too vague to look up, such as a general idea or a principle;
- the same subject as a topic the coach already has, however either is worded. That goes for the removed ones too: the coach does not want them back.
When several candidates are the same subject, choose the clearest name and give the numbers of the others in "same".
For each one you choose:
- "area" is the body area it belongs to, which may not be the one it was found under: ${[...areas.map((a) => a.code), GENERAL].join(", ")}. Use ${GENERAL} when it belongs to no one area.
- "title" is the candidate's own title, or that of one in its "same" if it is clearer, with a capital on the first word only, apart from names and abbreviations. Change nothing but capitals.
If there is nothing left to add, answer {"topics":[],"nothing_new":true}.
Answer with strict JSON only, no markdown: {"topics":[{"candidate":1,"same":[2],"area":"knee","title":"..."}]}

The body areas: ${areas.map(({ code, label }) => `${code} is ${label}`).join("; ")}.

Topics the coach already has:
${existing.map((t) => `- ${t.title} (${STATUS_WORDS[t.status]})`).join("\n") || "None."}

Candidates:
${candidates.map((c, i) => `[${i + 1}] ${c.title} (${c.body_area ?? GENERAL}, ${c.passages} ${c.passages === 1 ? "passage" : "passages"})`).join("\n")}`

/** For one area: the tokens of the instructions, and those allowed for an answer of 12 topics with many numbers each. */
const PROMPT_TOKENS = 400
const ANSWER_TOKENS = 1_500
/** The brackets and the number in front of a passage. */
const TOKENS_PER_NUMBER = 4
/** For the tidying: its instructions, its thinking (Sonnet always does some), and a candidate, read and answered. */
const TIDY_PROMPT_TOKENS = 600
const TIDY_THINKING_TOKENS = 2_000
const TOKENS_PER_CANDIDATE = { read: 20, answered: 35 }

export function estimateTopics(groups: TopicGroup[], existing: ExistingTopic[]): { usd: number; label: string } {
  const words = (text: string) => text.split(" ").length
  const titleTokens = existing.reduce((n, t) => n + words(t.title) * TOKENS_PER_WORD + TOKENS_PER_NUMBER, 0)
  const input = groups.reduce(
    (n, g) =>
      n +
      PROMPT_TOKENS +
      titleTokens +
      g.passages.reduce((m, p) => m + words(p.text) * TOKENS_PER_WORD + TOKENS_PER_NUMBER, 0),
    0,
  )
  const { haiku, sonnet } = PRICES_PER_MILLION
  // The most there can be: how many are found is not known yet.
  const candidates = groups.length * MAX_TOPICS
  const tidyInput = TIDY_PROMPT_TOKENS + titleTokens + candidates * TOKENS_PER_CANDIDATE.read
  const tidyOutput = TIDY_THINKING_TOKENS + candidates * TOKENS_PER_CANDIDATE.answered
  const usd =
    (input * haiku.input +
      groups.length * ANSWER_TOKENS * haiku.output +
      tidyInput * sonnet.input +
      tidyOutput * sonnet.output) /
    1_000_000
  return { usd, label: costLabel(usd) }
}

interface ModelReply {
  usage?: { prompt_tokens?: number; completion_tokens?: number; cost?: number } | null
  choices?: { message?: { content?: string | null }; error?: ProviderError }[]
  error?: ProviderError
}
type ProviderError = { code?: number | string }

/** One call. Never throws: `content` is null when it failed. Logs `what` it was for, never what was sent or answered. */
async function ask(
  what: string,
  model: { id: string; price: { input: number; output: number }; ms: number; max_tokens: number; reasoning: object },
  prompt: string,
): Promise<{ content: string | null; costUsd: number; balanceEmpty: boolean }> {
  let costUsd = 0
  try {
    const { max_tokens, reasoning } = model
    const body = {
      model: toOpenRouterModel(model.id),
      max_tokens,
      reasoning,
      messages: [{ role: "user", content: prompt }],
    }
    const signal = AbortSignal.timeout(model.ms)
    const res = (await getOpenRouterClient().chat.completions.create(body as never, {
      signal,
      // The library would wait as long as the provider asks before it tries again, and `signal` does not end that wait.
      maxRetries: 0,
    })) as ModelReply
    costUsd =
      res.usage?.cost ??
      ((res.usage?.prompt_tokens ?? 0) * model.price.input + (res.usage?.completion_tokens ?? 0) * model.price.output) /
        1_000_000
    // OpenRouter can answer HTTP 200 with the provider's failure inside. That is a failed call, not an empty answer.
    const error = res.error ?? res.choices?.[0]?.error
    if (error) throw Object.assign(new Error("the provider failed"), { status: error.code })
    return { content: res.choices?.[0]?.message?.content ?? "", costUsd, balanceEmpty: false }
  } catch (err) {
    // Not the message: a provider's can repeat what was sent to it.
    const { status, name } = err as { status?: unknown; name?: unknown }
    console.warn(`[study] ${what}: the call failed (${String(status ?? name)})`)
    return { content: null, costUsd, balanceEmpty: isPaymentRequired(err) }
  }
}
// Without `enabled: false` Haiku spends its budget on hidden reasoning.
const READER = {
  id: MODEL_HAIKU,
  price: PRICES_PER_MILLION.haiku,
  ms: CALL_MS,
  max_tokens: 4_000,
  reasoning: { enabled: false },
}
// Sonnet's thinking cannot be turned off; "low" is the least it does.
const TIDIER = {
  id: MODEL_SONNET,
  price: PRICES_PER_MILLION.sonnet,
  ms: TIDY_MS,
  max_tokens: 10_000,
  reasoning: { effort: "low" },
}

/** The list in a model's answer, or null when there is none to read. */
function answerIn(content: string | null): { topics: unknown[]; nothingNew: boolean } | null {
  if (!content) return null
  try {
    const { topics, nothing_new } = JSON.parse(content.slice(content.indexOf("{"), content.lastIndexOf("}") + 1))
    return Array.isArray(topics) ? { topics, nothingNew: nothing_new === true } : null
  } catch {
    return null
  }
}

/** Passes each title once, whatever its capitals and spacing, and none that is in `existing`. */
function onlyNewTitles(existing: ExistingTopic[]) {
  const seen = new Set(existing.map((t) => titleKey(t.title)))
  return ({ title }: { title: string }) => !seen.has(titleKey(title)) && Boolean(seen.add(titleKey(title)))
}

/** The topics the group's own passages back up. The courses come from those passages, never from the model. */
function backedUp(answered: unknown[], group: TopicGroup, existing: ExistingTopic[]): Candidate[] {
  return (
    answered
      .flatMap((t) => {
        const { title, passages: numbers } = (t ?? {}) as { title?: unknown; passages?: unknown }
        if (typeof title !== "string" || !Array.isArray(numbers)) return []
        const clean = cleanTitle(title)
        if (!clean || clean.length > TOPIC_TITLE_MAX) return []
        // Any number that is not a whole one in the list finds no passage.
        const cited = [...new Set(numbers)].flatMap((n) => (typeof n === "number" && group.passages[n - 1]) || [])
        if (cited.length < neededIn(group)) return []
        const course_ids = [...new Set(cited.map((p) => p.course_id))]
        return [{ title: clean, body_area: group.area, course_ids, passages: cited.length }]
      })
      // Before the limit, so that a title that cannot be added takes no place.
      .filter(onlyNewTitles(existing))
      .slice(0, MAX_TOPICS)
  )
}

/**
 * What the tidying chose, held to what it may do: choose among the candidates, each used once; join their courses; give
 * one of our areas; and use the title of any candidate it joined, with other capitals if it likes.
 */
function tidied(answered: unknown[], candidates: Candidate[], areas: readonly BodyArea[]): SuggestedTopic[] {
  const left = new Map(candidates.map((c, i) => [i + 1, c]))
  const take = (n: unknown): Candidate[] => {
    const own = left.get(n as number)
    left.delete(n as number)
    return own ? [own] : []
  }
  return answered.flatMap((t) => {
    const { candidate, same, area, title } = (t ?? {}) as Record<string, unknown>
    const [own] = take(candidate)
    if (!own) return []
    const joined = [own, ...(Array.isArray(same) ? same.flatMap(take) : [])]
    const known = area === GENERAL ? null : areas.find(({ code }) => code === area)?.code
    return [
      {
        title:
          typeof title === "string" && joined.some((c) => titleKey(c.title) === titleKey(title))
            ? cleanTitle(title)
            : own.title,
        body_area: known === undefined ? own.body_area : known,
        course_ids: [...new Set(joined.flatMap((c) => c.course_ids))],
      },
    ]
  })
}

/**
 * `existing` is every topic the business has, the removed ones too: none of them is suggested again. A group that fails
 * does not lose the others; its area is in `failedAreas`. Once the balance is empty no further area is asked about.
 * `topics` is null when the tidying failed: an untidied list is never given out. Empty means there is nothing new.
 */
export async function suggestTopics(
  groups: TopicGroup[],
  existing: ExistingTopic[],
  areas: readonly BodyArea[],
): Promise<{
  topics: SuggestedTopic[] | null
  failedAreas: (StudyBodyArea | null)[]
  balanceEmpty: boolean
  costUsd: number
}> {
  const found: (Candidate[] | null)[] = groups.map(() => null)
  let costUsd = 0
  let balanceEmpty = false
  const queue = groups.entries()
  const work = async () => {
    for (const [i, group] of queue) {
      if (balanceEmpty) return
      const what = `topics for ${group.area ?? GENERAL}`
      const reply = await ask(what, READER, areaPrompt(group, existing, areas))
      costUsd += reply.costUsd
      balanceEmpty ||= reply.balanceEmpty
      const answer = answerIn(reply.content)
      found[i] = answer && backedUp(answer.topics, group, existing)
      console.log(`[study] ${what}: ${found[i]?.length ?? "no list, 0"} of ${answer?.topics.length ?? 0} backed up`)
    }
  }
  await Promise.all(Array.from({ length: CALLS_AT_ONCE }, work))
  const failedAreas = groups.filter((_, i) => !found[i]).map((g) => g.area)
  const candidates = found.flatMap((own) => own ?? [])
  if (!candidates.length) return { topics: [], failedAreas, balanceEmpty, costUsd }

  // Asked even after an empty balance: what the other areas found is paid for, and this may still go through.
  const reply = await ask("topics, tidying", TIDIER, tidyPrompt(candidates, existing, areas))
  costUsd += reply.costUsd
  balanceEmpty ||= reply.balanceEmpty
  const answer = answerIn(reply.content)
  const chosen = answer ? tidied(answer.topics, candidates, areas) : []
  console.log(`[study] topics, tidying: ${chosen.length} of ${candidates.length} chosen`)
  const finished = chosen.length > 0 || (answer?.nothingNew && answer.topics.length === 0)
  if (!finished) return { topics: null, failedAreas, balanceEmpty, costUsd }
  // Two of one name are one topic, with the courses of both.
  const topics = chosen.filter(onlyNewTitles(existing)).map((topic) => {
    const named = chosen.filter((t) => titleKey(t.title) === titleKey(topic.title))
    return { ...topic, course_ids: [...new Set(named.flatMap((t) => t.course_ids))] }
  })
  return { topics, failedAreas, balanceEmpty, costUsd }
}
