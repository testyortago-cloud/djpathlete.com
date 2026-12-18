// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest"
import type { TopicPassage } from "@/lib/db/study-chunks"
import type { StudyBodyArea } from "@/lib/study/body-areas"

const createMock = vi.fn()
vi.mock("@/lib/ai/openrouter", async (orig) => ({
  ...(await orig<typeof import("@/lib/ai/openrouter")>()),
  getOpenRouterClient: () => ({ chat: { completions: { create: (...a: unknown[]) => createMock(...a) } } }),
}))

import { estimateTopics, groupForTopics, suggestTopics, type TopicGroup } from "@/lib/study/suggest-topics"

let n = 0
const passage = (course_id: string, body_areas: StudyBodyArea[], text = "some words"): TopicPassage => ({
  id: `p${n++}`,
  course_id,
  file_id: "f1",
  position: n,
  text,
  body_areas,
})
const many = (count: number, course: string, areas: StudyBodyArea[] = []) =>
  Array.from({ length: count }, () => passage(course, areas))
const group = (area: StudyBodyArea | null, courses: string[]): TopicGroup => ({
  area,
  passages: courses.map((course_id, i) => ({ course_id, text: `secret words ${i + 1}` })),
})
const ten = (area: StudyBodyArea | null = "knee") => group(area, [...Array(5).fill("c1"), ...Array(5).fill("c2")])

type Topic = { title: unknown; passages: unknown }
const answer = (topics: Topic[], cost = 0.001) => ({
  choices: [{ message: { content: JSON.stringify({ topics }) } }],
  usage: { cost },
})
const promptOf = (call: unknown[]) => (call[0] as { messages: { content: string }[] }).messages[0].content
/** Answers by the area the prompt names, so the order the calls come back in does not matter. */
const byArea = (replies: Record<string, unknown>) =>
  createMock.mockImplementation(async (body: never) => {
    const key = Object.keys(replies).find((k) => promptOf([body]).includes(`about: ${k}.`))
    const reply = replies[key ?? ""]
    if (reply instanceof Error) throw reply
    return reply
  })
const paymentRequired = () => Object.assign(new Error("Insufficient credits"), { status: 402 })

beforeEach(() => {
  createMock.mockReset()
  vi.spyOn(console, "warn").mockImplementation(() => {})
  vi.spyOn(console, "log").mockImplementation(() => {})
})

describe("groupForTopics", () => {
  it("groups by body area in the fixed order, a passage once in each of its areas, untagged ones last", () => {
    const groups = groupForTopics([
      passage("c1", [], "loose"),
      passage("c1", ["shoulder", "knee"], "both"),
      passage("c1", ["knee"], "knee"),
    ])
    expect(groups.map((g) => [g.area, g.passages.map((p) => p.text)])).toEqual([
      ["knee", ["both", "knee"]],
      ["shoulder", ["both"]],
      [null, ["loose"]],
    ])
  })

  it("sends the first 80 words, on one line", () => {
    const words = Array.from({ length: 100 }, (_, i) => `w${i}`)
    const [g] = groupForTopics([passage("c1", [], words.join("\n "))])
    expect(g.passages[0].text).toBe(words.slice(0, 80).join(" "))
  })

  it("sends at most 300 a group: a small course whole, the big ones sharing the rest, each from start to end", () => {
    const big = many(900, "big")
    const [g] = groupForTopics([...big, ...many(20, "small"), ...many(500, "mid")].map((p) => ({ ...p, text: p.id })))
    const count = (c: string) => g.passages.filter((p) => p.course_id === c).length
    expect(g.passages).toHaveLength(300)
    expect([count("small"), count("mid"), count("big")]).toEqual([20, 140, 140])
    const sent = g.passages.filter((p) => p.course_id === "big").map((p) => big.findIndex((b) => b.id === p.text))
    expect(new Set(sent).size).toBe(140)
    expect(sent[0]).toBe(0)
    expect(sent.at(-1)).toBeGreaterThan(880)
  })

  it("has no groups when there is nothing to read", () => {
    expect(groupForTopics([])).toEqual([])
  })
})

describe("estimateTopics", () => {
  it("grows with the words, the groups and the titles already there", () => {
    const one = estimateTopics([ten()], []).usd
    expect(one).toBeGreaterThan(0)
    expect(estimateTopics([ten(), ten("hip")], []).usd).toBeCloseTo(2 * one, 10)
    expect(estimateTopics([ten()], Array(500).fill("Hamstring strain")).usd).toBeGreaterThan(one)
  })
})

describe("suggestTopics", () => {
  it("asks Haiku once a group, with no reasoning, the numbered passages and the titles already there", async () => {
    createMock.mockResolvedValue(answer([]))
    await suggestTopics([ten()], ["Jumper's knee"])
    expect(createMock).toHaveBeenCalledTimes(1)
    expect(createMock.mock.calls[0][0]).toMatchObject({
      model: "anthropic/claude-haiku-5.5",
      reasoning: { enabled: false },
    })
    const prompt = promptOf(createMock.mock.calls[0])
    expect(prompt).toContain("[1] secret words 1\n[2] secret words 2\n")
    expect(prompt).toContain("[10] secret words 10")
    expect(prompt).toContain(`"Jumper's knee"`)
  })

  it("takes the courses from the passages, never from the model", async () => {
    createMock.mockResolvedValue(
      answer([{ title: " Patellar   tendon pain ", passages: [1, 2, 6], course_ids: ["x"] } as Topic]),
    )
    expect((await suggestTopics([ten()], [])).topics).toEqual([
      { title: "Patellar tendon pain", body_area: "knee", course_ids: ["c1", "c2"] },
    ])
  })

  it.each([
    ["one valid number in a big group", [3]],
    ["the same number twice", [3, 3]],
    ["one valid and the rest out of range", [3, 0, 11, -1, 999]],
    ["numbers that are not whole, or not numbers", [3, 4.5, "4", null, {}]],
    ["no list", "1, 2"],
    ["nothing", undefined],
  ])("drops a topic with %s", async (_name, passages) => {
    createMock.mockResolvedValue(
      answer([
        { title: "Shaky", passages },
        { title: "Solid", passages: [1, 2] },
      ]),
    )
    expect((await suggestTopics([ten()], [])).topics.map((t) => t.title)).toEqual(["Solid"])
  })

  it.each([
    [5, ["One"]],
    [6, []],
  ])("in a group of %i passages, one passage keeps %j", async (size, kept) => {
    createMock.mockResolvedValue(
      answer([
        { title: "One", passages: [1, 99] },
        { title: "None", passages: [99] },
      ]),
    )
    const { topics } = await suggestTopics([group("knee", Array(size).fill("c1"))], [])
    expect(topics.map((t) => t.title)).toEqual(kept)
  })

  it.each([
    ["not text", 7],
    ["blank", "  "],
    ["over 120 characters", "a".repeat(121)],
  ])("drops a title that is %s", async (_name, title) => {
    createMock.mockResolvedValue(answer([{ title, passages: [1, 2] }]))
    expect(await suggestTopics([ten()], [])).toMatchObject({ topics: [], failedAreas: [] })
  })

  it("keeps at most 12 a group", async () => {
    createMock.mockResolvedValue(answer(Array.from({ length: 20 }, (_, i) => ({ title: `T ${i}`, passages: [1, 2] }))))
    expect((await suggestTopics([ten()], [])).topics).toHaveLength(12)
  })

  it("drops a title already there in other capitals or spacing, and the same one from a later group", async () => {
    let first: (v: unknown) => void = () => {}
    createMock.mockImplementation((body: never) =>
      promptOf([body]).includes("about: Knee.")
        ? new Promise((r) => (first = r))
        : Promise.resolve(
            answer([
              { title: "JUMPER'S  knee", passages: [1, 2] },
              { title: "Groin strain", passages: [1, 2] },
            ]),
          ).then(
            (a) => (
              setTimeout(
                () =>
                  first(
                    answer([
                      { title: "Jumper's knee", passages: [1, 2] },
                      { title: "ACL  TEAR", passages: [1, 2] },
                    ]),
                  ),
                5,
              ),
              a
            ),
          ),
    )
    const { topics } = await suggestTopics([ten("knee"), ten("hip")], ["ACL tear"])
    // The knee is first in the list, though its answer came last.
    expect(topics.map((t) => [t.title, t.body_area])).toEqual([
      ["Jumper's knee", "knee"],
      ["Groin strain", "hip"],
    ])
  })

  it.each([
    ["a failed call", Object.assign(new Error("secret words in an error"), { status: 500 }), 0.001],
    ["an answer that is not JSON", { choices: [{ message: { content: "Sorry, no" } }], usage: { cost: 0.002 } }, 0.003],
    ["an answer with no list", { choices: [{ message: { content: "{}" } }], usage: { cost: 0.002 } }, 0.003],
    ["no answer at all", {}, 0.001],
    ["a failure inside a 200", { error: { code: 503, message: "secret words" }, usage: { cost: 0.002 } }, 0.003],
  ])("keeps the other groups and counts what was spent after %s", async (_name, reply, cost) => {
    byArea({ Knee: reply, "Hip and groin": answer([{ title: "Groin strain", passages: [1, 2] }]) })
    const out = await suggestTopics([ten("knee"), ten("hip")], [])
    expect(out.topics.map((t) => t.title)).toEqual(["Groin strain"])
    expect(out.failedAreas).toEqual(["knee"])
    expect(out.balanceEmpty).toBe(false)
    expect(out.costUsd).toBeCloseTo(cost, 10)
    const logged = JSON.stringify([...vi.mocked(console.warn).mock.calls, ...vi.mocked(console.log).mock.calls])
    expect(logged).not.toContain("secret words")
  })

  it.each([
    ["thrown", () => paymentRequired()],
    ["inside a 200", () => ({ error: { code: 402, message: "Insufficient credits" } })],
  ])("on a 402 %s, keeps what worked and starts no more calls", async (_name, reply) => {
    byArea({
      Knee: answer([{ title: "Jumper's knee", passages: [1, 2] }]),
      "Ankle and foot": reply(),
      "Hip and groin": answer([]),
    })
    const areas: StudyBodyArea[] = ["knee", "ankle", "hip", "back", "shoulder", "elbow", "neck"]
    const out = await suggestTopics(
      areas.map((a) => ten(a)),
      [],
    )
    expect(out.topics.map((t) => t.title)).toEqual(["Jumper's knee"])
    expect(out.balanceEmpty).toBe(true)
    expect(out.failedAreas).toContain("ankle")
    expect(out.failedAreas).toContain("neck")
    expect(createMock.mock.calls.length).toBeLessThan(areas.length)
  })

  it("makes at most 3 calls at once", async () => {
    let going = 0
    let most = 0
    createMock.mockImplementation(async () => {
      most = Math.max(most, ++going)
      await new Promise((r) => setTimeout(r, 2))
      going--
      return answer([])
    })
    await suggestTopics(
      Array.from({ length: 9 }, () => ten()),
      [],
    )
    expect(createMock).toHaveBeenCalledTimes(9)
    expect(most).toBe(3)
  })

  it("works the cost out from the tokens when the answer carries none", async () => {
    createMock.mockResolvedValue({ ...answer([]), usage: { prompt_tokens: 1_000_000, completion_tokens: 1_000_000 } })
    expect((await suggestTopics([ten()], [])).costUsd).toBeCloseTo(0.6, 10)
  })
})
