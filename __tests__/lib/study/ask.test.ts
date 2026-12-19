// @vitest-environment node
// Which passages a question is answered from. What is done with them is tested through the route: ask-route.test.ts.
import { beforeEach, describe, it, expect, vi } from "vitest"

vi.mock("@/lib/supabase", () => ({ createServiceRoleClient: () => ({}) }))
const matchMock = vi.fn()
vi.mock("@/lib/db/study-chunks", () => ({ matchStudyChunks: (_db: unknown, ...a: unknown[]) => matchMock(...a) }))
const modelMock = vi.fn()
vi.mock("@/lib/ai/openrouter", async (orig) => ({
  ...(await orig<typeof import("@/lib/ai/openrouter")>()),
  getOpenRouterClient: () => ({ chat: { completions: { create: async (body: unknown) => modelMock(body) } } }),
}))

import type { StudyChunkMatch } from "@/lib/db/study-chunks"
import { findPassages, MIN_SIMILARITY, pickPassages, writeAnswer } from "@/lib/study/ask"
import { MOST_QUESTION_PASSAGES } from "@/lib/study/estimate"

/** `n` passages of a course, the best first. Scores are by rank, as the search gives them. */
const found = (course_id: string, n: number, similarity = 0.5) =>
  Array.from({ length: n }, (_, i) => ({
    id: `${course_id}-${i}`,
    course_id,
    file_id: `f-${course_id}`,
    score: 0.03 - i * 0.0001,
    similarity,
  })) as StudyChunkMatch[]
const ids = (passages: StudyChunkMatch[]) => passages.map((p) => p.id)
const FAR = MIN_SIMILARITY - 0.01

describe("pickPassages", () => {
  it("hears a small course whose near passages a big one kept out of the search over both", () => {
    const big = found("big", 80)
    const picked = pickPassages({ together: big, apart: [big, found("small", 5, 0.45)] })
    expect(ids(picked)).toEqual([...ids(big.slice(0, 12)), "small-0", "small-1"])
  })

  it("leaves the course that answers its best 12, however many courses there are", () => {
    const answers = found("answers", 40, 0.6)
    // The nearest of the others is c8.
    const others = Array.from({ length: 9 }, (_, i) => found(`c${i}`, 4, 0.3 + i * 0.01))
    const picked = ids(pickPassages({ together: answers, apart: [answers, ...others] }))
    // As many as the cost on the page counts, and no more.
    expect(picked).toHaveLength(MOST_QUESTION_PASSAGES)
    expect(picked.slice(0, 12)).toEqual(ids(answers.slice(0, 12)))
    // Not room for all 18 passages of the others: the nearest have it.
    expect(picked.slice(12, 14)).toEqual(["c8-0", "c8-1"])
    expect(picked.some((id) => /^c[012]-/.test(id))).toBe(false)
  })

  it("adds nothing of a course that is too far off, and only what is near of one that is partly", () => {
    const big = found("big", 20)
    const partly = [...found("partly", 1, FAR), ...found("partly", 3).slice(1, 2)]
    expect(ids(pickPassages({ together: big, apart: [big, found("far", 3, FAR), partly] })).slice(12)).toEqual([
      "partly-1",
    ])
  })

  it("fills a course up to 2, with no passage twice", () => {
    const [big, one] = [found("big", 11), found("one", 3)]
    const picked = ids(pickPassages({ together: [...big, one[0]], apart: [big, one] }))
    expect(picked).toEqual([...ids(big), "one-0", "one-1"])
    expect(ids(pickPassages({ together: [...big.slice(0, 10), ...one], apart: [big, one] })).slice(10)).toEqual([
      "one-0",
      "one-1",
    ])
  })

  it("takes none when even the nearest of all the searches is too far off", () => {
    const far = found("a", 5, FAR)
    expect(pickPassages({ together: far, apart: [far, found("b", 5, FAR)] })).toEqual([])
    expect(pickPassages({ together: [], apart: [] })).toEqual([])
    expect(pickPassages({ together: found("a", 5, MIN_SIMILARITY), apart: [] })).toHaveLength(5)
    // Near only in the search of its own course: what the search over all has is given too.
    expect(ids(pickPassages({ together: far, apart: [far, found("b", 1)] }))).toEqual([...ids(far), "b-0"])
  })

  it("lets the writer decide when it is not known how near they are: that is never 'not covered'", () => {
    const unknown = found("c", 2).map((p) => ({ ...p, similarity: undefined as never }))
    expect(pickPassages({ together: unknown, apart: [] })).toHaveLength(2)
  })
})

describe("findPassages", () => {
  const file = (course_id: string) => ({ id: `f-${course_id}`, course_id })
  const search = (question: string, ready: { id: string; course_id: string }[]) =>
    findPassages("biz", [1], { question, body_areas: ["neck"] }, ready)
  beforeEach(() => void matchMock.mockReset().mockResolvedValue([]))

  it("searches for any of the question's words, with nothing in them that the search reads as a sign", async () => {
    await search(`Is "cold" or hot-water -safe?`, [file("a")])
    // One course: once is enough.
    expect(matchMock.mock.calls).toEqual([
      [
        "biz",
        { embedding: [1], query: "Is or cold or hot or water or safe", areas: ["neck"], courseIds: ["a"], limit: 80 },
      ],
    ])
  })

  it("searches the courses together and each by itself, and leaves out what is in a file that is not ready", async () => {
    matchMock.mockImplementation(async (_biz, { courseIds }: { courseIds: string[] }) => [
      ...courseIds.flatMap((id) => found(id, 1)),
      { ...found("a", 2)[1], file_id: "read again" },
    ])
    const { together, apart } = await search("neck pain", [file("a"), file("a"), file("b")])
    expect(matchMock.mock.calls.map(([, { courseIds }]) => courseIds)).toEqual([["a", "b"], ["a"], ["b"]])
    expect(ids(together)).toEqual(["a-0", "b-0"])
    expect(apart.map(ids)).toEqual([["a-0"], ["b-0"]])
  })
})

describe("what the writer is told", () => {
  // Measured on the real model with exactly these words (P6.6, 19 December 2026). The check of a line never sees the
  // question, so a word that is only in the question gets a right line thrown away. And it lets a line pass that does
  // not say which group its passage speaks of, so a coach who asks about another group would take it for his own. The
  // "In" matters: "activity was greater in patients" reads like patients against other people.
  it("takes a line's words and its group of people from its passages, and answers for one person only what is said of all or of them", async () => {
    modelMock.mockResolvedValue({ choices: [{ message: { content: `{"answer":[]}` } }], usage: { cost: 0.01 } })
    const passages = found("a", 1).map((p) => ({ ...p, text: "Stop a lunge when it hurts." }))
    await writeAnswer("When should a runner stop?", passages, new AbortController().signal)
    const told = modelMock.mock.calls[0][0].messages[0].content
    expect(told).toContain(
      `name the muscle, test, exercise or problem in every line, in the words of the passages it cites. What they do not name stays out of the line, also when the question is about it: a person, a group, a sport or a body part. But when a passage speaks of one group of people, such as patients with one problem or athletes of one sport, every line from it begins with that group in full, as in "In patients with knee pain, ...".`,
    )
    expect(told).toContain(
      `A passage that speaks in general, or of a wider group that they belong to, still answers a question about one person or group: when the question is about runners and the passage says "Stop a lunge when it hurts.", the line is "Stop a lunge when it hurts." But when the question asks what is different or special for them, such as whether it is safe, another dose, a limit or an age, only a passage that speaks of them answers it.`,
    )
  })
})
