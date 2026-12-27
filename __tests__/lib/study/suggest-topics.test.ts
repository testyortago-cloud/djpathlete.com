// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest"
import type { TopicPassage } from "@/lib/db/study-chunks"
import { STUDY_BODY_AREAS, type BodyArea, type StudyBodyArea } from "@/lib/study/body-areas"

/** The area calls (Haiku), and the one that tidies what they found (Sonnet). */
const createMock = vi.fn()
const tidyMock = vi.fn()
vi.mock("@/lib/ai/openrouter", async (orig) => ({
  ...(await orig<typeof import("@/lib/ai/openrouter")>()),
  getOpenRouterClient: () => ({
    chat: {
      completions: {
        create: (body: { model: string }, ...a: unknown[]) =>
          body.model.includes("sonnet") ? tidyMock(body, ...a) : createMock(body, ...a),
      },
    },
  }),
}))

import * as topics from "@/lib/study/suggest-topics"
import type { ExistingTopic, TopicGroup } from "@/lib/study/suggest-topics"

const { estimateTopics } = topics
const groupForTopics = (passages: TopicPassage[], areas: readonly BodyArea[] = STUDY_BODY_AREAS) =>
  topics.groupForTopics(passages, areas)
const suggestTopics = (
  groups: TopicGroup[],
  existing: ExistingTopic[],
  areas: readonly BodyArea[] = STUDY_BODY_AREAS,
) => topics.suggestTopics(groups, existing, areas)
const CALF = { code: "own-0a1b2c3d", label: "Calf and shin" } as const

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
const had = (title: string, status: "kept" | "suggested" | "dismissed" = "kept") => ({ title, status })
const paymentRequired = () => Object.assign(new Error("Insufficient credits"), { status: 402 })

/** What the tidying was given to choose from: "Title (area, n passages)". */
const candidates = () => [...promptOf(tidyMock.mock.calls[0]).matchAll(/^\[\d+\] (.*)$/gm)].map((m) => m[1])
const keeps = (topics: object[], cost = 0) => ({
  ...answer([]),
  choices: [{ message: { content: JSON.stringify({ topics }) } }],
  usage: { cost },
})
const raw = (content: string) => ({ choices: [{ message: { content } }], usage: { cost: 0.02 } })

beforeEach(() => {
  createMock.mockReset()
  tidyMock.mockReset()
  // Unless a test says otherwise, the tidying keeps everything as it is.
  tidyMock.mockImplementation(async () => keeps(candidates().map((_, i) => ({ candidate: i + 1 }))))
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
    // The tidying alone: up to 12 topics of 35 tokens and 2,000 of thinking, at $10 a million.
    expect(one).toBeGreaterThan((2_000 + 12 * 35) / 100_000)
    expect(estimateTopics([ten(), ten("hip")], []).usd - one).toBeGreaterThan((12 * 35) / 100_000)
    expect(estimateTopics([ten()], Array(500).fill(had("Hamstring strain"))).usd).toBeGreaterThan(one)
  })
})

describe("suggestTopics", () => {
  it("asks Haiku once a group, with no reasoning, the numbered passages and the titles already there", async () => {
    createMock.mockResolvedValue(answer([]))
    await suggestTopics([ten()], [had("Jumper's knee")])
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

  it("asks about an area of his own by its name, and lets the tidying put a topic in it", async () => {
    const areas = [...STUDY_BODY_AREAS, CALF]
    expect(groupForTopics([passage("c1", ["ankle", CALF.code])], areas).map((g) => g.area)).toEqual([
      "ankle",
      CALF.code,
    ])
    createMock.mockResolvedValue(answer([{ title: "Calf strain", passages: [1, 6] }]))
    tidyMock.mockResolvedValue(keeps([{ candidate: 1, area: CALF.code }]))
    const found = await suggestTopics([ten("ankle"), ten(CALF.code)], [], areas)
    expect(createMock.mock.calls.map((c) => promptOf(c)).join()).toContain("They are about: Calf and shin.")
    expect(promptOf(tidyMock.mock.calls[0])).toContain("own-0a1b2c3d is Calf and shin")
    expect(found.topics).toEqual([{ title: "Calf strain", body_area: CALF.code, course_ids: ["c1", "c2"] }])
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
    expect((await suggestTopics([ten()], [])).topics?.map((t) => t.title)).toEqual(["Solid"])
  })

  it.each([
    [9, ["One"]],
    [10, []],
  ])("in a group of %i passages, one passage keeps %j", async (size, kept) => {
    createMock.mockResolvedValue(
      answer([
        { title: "One", passages: [1, 99] },
        { title: "None", passages: [99] },
      ]),
    )
    const { topics } = await suggestTopics([group("knee", Array(size).fill("c1"))], [])
    expect(topics?.map((t) => t.title)).toEqual(kept)
  })

  it.each([
    ["not text", 7],
    ["blank", "  "],
    ["over 120 characters", "a".repeat(121)],
  ])("drops a title that is %s", async (_name, title) => {
    createMock.mockResolvedValue(answer([{ title, passages: [1, 2] }]))
    expect(await suggestTopics([ten()], [])).toMatchObject({ topics: [], failedAreas: [] })
  })

  it.each([
    [1, false],
    [9, false],
    [10, true],
  ])("tells a group of %i what it takes to back up a topic", async (size, two) => {
    createMock.mockResolvedValue(answer([]))
    await suggestTopics([group("knee", Array(size).fill("c1"))], [])
    expect(promptOf(createMock.mock.calls[0]).includes("Leave out a topic that only one passage mentions.")).toBe(two)
  })

  it("titles the business has, or the group repeats, take none of the 12 places", async () => {
    const named = (title: string) => ({ title, passages: [1, 2] })
    const old = Array.from({ length: 8 }, (_, i) => `Old ${i}`)
    createMock.mockResolvedValue(
      answer([
        ...old.map(named),
        named("New 0"),
        named("NEW  0"),
        ...Array.from({ length: 11 }, (_, i) => named(`New ${i + 1}`)),
      ]),
    )
    const { topics } = await suggestTopics(
      [ten()],
      old.map((t) => had(t, "dismissed")),
    )
    expect(topics?.map((t) => t.title)).toEqual(Array.from({ length: 12 }, (_, i) => `New ${i}`))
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
    const { topics } = await suggestTopics([ten("knee"), ten("hip")], [had("ACL tear")])
    // The knee is first in the list, though its answer came last.
    expect(topics?.map((t) => [t.title, t.body_area])).toEqual([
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
    expect(out.topics?.map((t) => t.title)).toEqual(["Groin strain"])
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
    // More than are asked about at once, with Neck last.
    const areas: StudyBodyArea[] = ["knee", "ankle", "hip", "back", "shoulder", "elbow", "hamstring", "back", "neck"]
    const out = await suggestTopics(
      areas.map((a) => ten(a)),
      [],
    )
    expect(out.topics?.map((t) => t.title)).toEqual(["Jumper's knee"])
    expect(out.balanceEmpty).toBe(true)
    expect(out.failedAreas).toContain("ankle")
    expect(out.failedAreas).toContain("neck")
    expect(createMock.mock.calls.length).toBeLessThan(areas.length)
  })

  it("makes at most 7 calls at once", async () => {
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
    expect(most).toBe(7)
  })

  it("works the cost out from the tokens when the answer carries none", async () => {
    createMock.mockResolvedValue({ ...answer([]), usage: { prompt_tokens: 1_000_000, completion_tokens: 1_000_000 } })
    expect((await suggestTopics([ten()], [])).costUsd).toBeCloseTo(0.6, 10)
  })
})

describe("the tidying", () => {
  const find = (title: string, passages = [1, 2]) => ({ title, passages })
  /** Knee: 1 ACL tear, 2 Knee. Hip: 3 acl TEARS, 4 Groin strain. */
  const run = (existing: ReturnType<typeof had>[] = []) => {
    byArea({
      Knee: answer([find("ACL tear"), find("Knee", [1, 2, 3])]),
      "Hip and groin": answer([find("acl TEARS", [6, 7]), find("Groin strain")]),
    })
    return suggestTopics([ten("knee"), ten("hip")], existing)
  }

  it("is one Sonnet call over every candidate, with its area and count, and what the business has", async () => {
    await run([had("Kept one"), had("Waiting", "suggested"), had("Gone", "dismissed")])
    expect(tidyMock).toHaveBeenCalledTimes(1)
    expect(tidyMock.mock.calls[0][0]).toMatchObject({
      model: "anthropic/claude-sonnet-5.5",
      reasoning: { effort: "low" },
    })
    expect(candidates()).toEqual([
      "ACL tear (knee, 2 passages)",
      "Knee (knee, 3 passages)",
      "acl TEARS (hip, 2 passages)",
      "Groin strain (hip, 2 passages)",
    ])
    const prompt = promptOf(tidyMock.mock.calls[0])
    for (const line of ["- Kept one (kept)", "- Waiting (suggested)", "- Gone (removed)"])
      expect(prompt).toContain(line)
  })

  it("drops what it leaves out, joins the courses of one subject, and takes its area", async () => {
    tidyMock.mockResolvedValue(
      keeps([
        { candidate: 1, same: [3], area: "general", title: "ACL tear" },
        { candidate: 4, same: [], area: "hamstring", title: "Groin strain" },
      ]),
    )
    expect((await run()).topics).toEqual([
      { title: "ACL tear", body_area: null, course_ids: ["c1", "c2"] },
      { title: "Groin strain", body_area: "hamstring", course_ids: ["c1"] },
    ])
  })

  it("lets it change a title's capitals and nothing else", async () => {
    tidyMock.mockResolvedValue(
      keeps([
        { candidate: 3, title: "ACL tears" },
        { candidate: 4, title: "Adductor strain" },
        { candidate: 2, title: 7 },
      ]),
    )
    expect((await run()).topics?.map((t) => t.title)).toEqual(["ACL tears", "Groin strain", "Knee"])
  })

  it("lets it use the title of a candidate it merged in, in other capitals too, but no invented one", async () => {
    tidyMock.mockResolvedValue(
      keeps([
        { candidate: 2, same: [3], title: "ACL Tears" },
        { candidate: 4, same: [1], title: "Adductor strain" },
      ]),
    )
    expect((await run()).topics?.map((t) => t.title)).toEqual(["ACL Tears", "Groin strain"])
    expect(promptOf(tidyMock.mock.calls[0])).toContain('or that of one in its "same"')
  })

  it("checks the title it ends up with: one taken from a merged candidate is not listed twice", async () => {
    byArea({
      Knee: answer([
        { title: "Plantar fascia", passages: [1, 2] },
        { title: "Plantar fascia pain", passages: [3, 4] },
      ]),
      "Hip and groin": answer([{ title: "Plantar Fascia Pain", passages: [1, 2] }]),
    })
    tidyMock.mockResolvedValue(keeps([{ candidate: 1, same: [2], title: "Plantar fascia pain" }, { candidate: 3 }]))
    const { topics } = await suggestTopics([ten("knee"), ten("hip")], [])
    expect(topics?.map((t) => t.title)).toEqual(["Plantar fascia pain"])
  })

  it("never gives a topic the name of a removed one", async () => {
    byArea({
      Knee: answer([
        { title: "Plantar fascia loading", passages: [1, 2] },
        { title: "Plantar fascia pain", passages: [3, 4] },
      ]),
    })
    tidyMock.mockResolvedValue(keeps([{ candidate: 1, same: [2], title: "plantar fascia pain" }]))
    const { topics } = await suggestTopics([ten("knee")], [had("Plantar fascia pain", "dismissed")])
    expect(candidates()).toEqual(["Plantar fascia loading (knee, 2 passages)"])
    expect(topics?.map((t) => t.title)).toEqual(["Plantar fascia loading"])
  })

  it("ignores numbers that name no candidate, or one already used, and an area that is not one", async () => {
    tidyMock.mockResolvedValue(
      keeps([
        { candidate: 1, same: [3, 3, 1, 99, "4", null], area: "calf" },
        { candidate: 3 },
        { candidate: 1 },
        { candidate: 99 },
        { candidate: 0 },
        { candidate: "4" },
        null as never,
        { candidate: 4, same: "2" },
      ]),
    )
    expect((await run()).topics).toEqual([
      { title: "ACL tear", body_area: "knee", course_ids: ["c1", "c2"] },
      { title: "Groin strain", body_area: "hip", course_ids: ["c1"] },
    ])
  })

  it("still checks the titles after it: two kept candidates of one name are one topic", async () => {
    byArea({ Knee: answer([find("ACL tear")]), "Hip and groin": answer([find("ACL  Tear")]) })
    expect((await suggestTopics([ten("knee"), ten("hip")], [])).topics).toHaveLength(1)
  })

  it("joins the courses of two kept candidates of one name", async () => {
    byArea({ Knee: answer([find("ACL tear")]), "Hip and groin": answer([find("ACL  Tear", [5, 6])]) })
    const { topics } = await suggestTopics([ten("knee"), ten("hip")], [])
    expect(topics).toEqual([{ title: "ACL tear", body_area: "knee", course_ids: ["c1", "c2"] }])
  })

  it("stops every call on time, and never tries one again: the wait between tries has no limit", async () => {
    await run()
    const options = [...createMock.mock.calls, ...tidyMock.mock.calls].map((call) => call[1])
    expect(options).toHaveLength(3)
    for (const o of options) expect(o).toEqual({ signal: expect.any(AbortSignal), maxRetries: 0 })
  })

  it("takes nothing new for an answer", async () => {
    tidyMock.mockResolvedValue(raw('{"topics":[],"nothing_new":true}'))
    expect(await run()).toMatchObject({ topics: [], balanceEmpty: false })
  })

  it("is not asked when there is nothing to tidy", async () => {
    createMock.mockResolvedValue(answer([]))
    expect((await suggestTopics([ten()], [])).topics).toEqual([])
    expect(tidyMock).not.toHaveBeenCalled()
  })

  it.each([
    ["is not JSON", raw("Sorry"), false],
    ["keeps nothing and does not say so", raw('{"topics":[]}'), false],
    ["names no candidate", raw('{"topics":[{"candidate":99}]}'), false],
    ["is a failure inside a 200", { error: { code: 503 }, usage: { cost: 0.02 } }, false],
    ["is a 402 inside a 200", { error: { code: 402 }, usage: { cost: 0.02 } }, true],
  ])("gives no list at all when the answer %s, and counts all that was spent", async (_name, reply, balanceEmpty) => {
    tidyMock.mockResolvedValue(reply)
    const out = await run()
    expect(out).toMatchObject({ topics: null, balanceEmpty, failedAreas: [] })
    expect(out.costUsd).toBeCloseTo(0.022, 10)
  })

  it("gives no list when the call throws a 402", async () => {
    tidyMock.mockRejectedValue(paymentRequired())
    expect(await run()).toMatchObject({ topics: null, balanceEmpty: true, costUsd: 0.002 })
  })

  it("logs no titles", async () => {
    await run()
    const logged = JSON.stringify([...vi.mocked(console.warn).mock.calls, ...vi.mocked(console.log).mock.calls])
    expect(logged).not.toMatch(/ACL|Groin/)
  })
})
