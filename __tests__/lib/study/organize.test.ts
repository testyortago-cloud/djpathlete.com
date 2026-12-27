// @vitest-environment node
// How things could be grouped. Only the model is faked: the prompt, the reading of its answer and the cost are the real ones.
import { describe, it, expect, vi, beforeEach } from "vitest"

const createMock = vi.fn()
vi.mock("@/lib/ai/openrouter", async (orig) => ({
  ...(await orig<typeof import("@/lib/ai/openrouter")>()),
  getOpenRouterClient: () => ({ chat: { completions: { create: (body: unknown) => createMock(body) } } }),
}))

import { costOfError } from "@/lib/study/ask-model"
import { readGroups, suggestGroups, type SortKind } from "@/lib/study/organize"
import { MOST_TO_SORT } from "@/lib/validators/study"

const said = (...groups: [title: unknown, ...items: unknown[]][]) =>
  JSON.stringify({ groups: groups.map(([title, ...items]) => ({ title, items })) })
const answer = (content: string, cost = 0.001, finish_reason = "stop") => ({
  choices: [{ message: { content }, finish_reason }],
  usage: { cost },
})
const NAMES = ["Knee pain", "Runner's knee", "Neck"].map((name) => ({ name }))
const suggest = (kind: SortKind = "courses", items: { name: string; about?: string }[] = NAMES, there: string[] = []) =>
  suggestGroups(kind, items, there, AbortSignal.timeout(5_000))
const prompt = () => createMock.mock.calls[0][0].messages[0].content as string

beforeEach(() => {
  createMock.mockReset()
  createMock.mockResolvedValue(answer(said(["Knee", 1, 2])))
})

describe("what can be used of the answer", () => {
  it("counts from 0, and leaves out what is in no group", () => {
    expect(readGroups("files", said(["Knee", 1, 3], ["Neck", 4]), 4, [])).toEqual([
      { title: "Knee", items: [0, 2] },
      { title: "Neck", items: [3] },
    ])
  })

  it("puts each thing in one group, the first, and drops numbers that are nothing", () => {
    const text = said(["Knee", 1, 1, 0, 5, 1.5, null], ["Neck", 1, 2], ["Hip", 2])
    expect(readGroups("files", text, 4, [])).toEqual([
      { title: "Knee", items: [0] },
      { title: "Neck", items: [1] },
    ])
  })

  it("makes one group of two with the same name, and drops one that is empty or has no name", () => {
    const text = said(["Knee pain", 1], [" ", 2], ["Neck"], [7, 3], ["knee  PAIN", 4])
    expect(readGroups("files", text, 4, [])).toEqual([{ title: "Knee pain", items: [0, 3] }])
  })

  it("writes the name of a group that is there as it is there", () => {
    expect(readGroups("upload", said(["acl rehab", 1]), 1, ["ACL Rehab"])).toEqual([{ title: "ACL Rehab", items: [0] }])
  })

  it("makes no new folder for one course; one that is there may get one", () => {
    const text = said(["Knee", 1, 2], ["Neck", 3], ["Hip", 4])
    expect(readGroups("courses", text, 4, ["Hip"])?.map((g) => g.title)).toEqual(["Knee", "Hip"])
    expect(readGroups("files", text, 4, ["Hip"])).toHaveLength(3)
    expect(readGroups("upload", text, 4, ["Hip"])).toHaveLength(3)
  })

  it("cuts a name to what the database takes", () => {
    expect(readGroups("files", said(["a".repeat(300), 1]), 1, [])![0].title).toHaveLength(200)
  })

  it.each(["", "Sorry, I can't.", "[]", `{"folders":[]}`, `{"groups":"none"}`])("is null when it says %j", (text) => {
    expect(readGroups("files", text, 1, [])).toBeNull()
  })

  it("is no group at all when nothing goes together: that is an answer", () => {
    expect(readGroups("courses", said(), 3, [])).toEqual([])
  })
})

describe("asking", () => {
  it("numbers the things from 1, with what they are about when that is known", async () => {
    await suggest("courses", [{ name: "Knee pain", about: "Knee, ACL" }, { name: `A "B" course` }])
    expect(prompt()).toContain(`[1] "Knee pain. About: Knee, ACL"\n[2] "A \\"B\\" course"`)
    expect(prompt()).not.toContain("there already")
  })

  it("says what is there, and to put a file in a course only when it is a part of that very course", async () => {
    await suggest("upload", NAMES, [`Neck "2"`, "Knee"])
    expect(prompt()).toContain(`These are there already: ["Neck \\"2\\"","Knee"]`)
    expect(prompt()).toContain("only for a file whose name says that it is a part of that very course")
  })

  it.each([
    ["courses", "folder"],
    ["files", "module"],
    ["upload", "course"],
  ] as const)("asks for %s in a %s", async (kind, group) => {
    await suggest(kind)
    expect(prompt()).toContain(`Every number goes in one ${group} at most.`)
  })

  it("asks Haiku, with room for an answer about the most it takes", async () => {
    await suggest("files", Array(MOST_TO_SORT).fill({ name: "a" }))
    const body = createMock.mock.calls[0][0]
    expect(body.model).toContain("haiku")
    // Each number is about 3 tokens with its comma.
    expect(body.max_tokens).toBeGreaterThan(MOST_TO_SORT * 3 + 1_000)
  })

  it("gives the groups with what it cost", async () => {
    expect(await suggest()).toEqual({ groups: [{ title: "Knee", items: [0, 1] }], costUsd: 0.001 })
    expect(createMock).toHaveBeenCalledTimes(1)
  })

  it.each([
    ["can't be read", answer("I think so", 0.002)],
    ["was cut off", answer(said(["Knee", 1, 2]), 0.002, "length")],
  ])("asks once more when the answer %s, and counts both", async (_why, first) => {
    createMock.mockResolvedValueOnce(first)
    expect((await suggest()).costUsd).toBeCloseTo(0.003, 10)
    expect(createMock).toHaveBeenCalledTimes(2)
  })

  it("gives up after two, and says what they cost", async () => {
    createMock.mockResolvedValue(answer("no", 0.002))
    const err = await suggest().catch((e) => e)
    expect(err).toBeInstanceOf(Error)
    expect(costOfError(err)).toBeCloseTo(0.004, 10)
    expect(createMock).toHaveBeenCalledTimes(2)
  })

  it("passes on why the model refused, with what was spent before it", async () => {
    createMock
      .mockResolvedValueOnce(answer("no", 0.002))
      .mockRejectedValue(Object.assign(new Error("no money"), { status: 402 }))
    const err = await suggest().catch((e) => e)
    expect(err.status).toBe(402)
    expect(costOfError(err)).toBeCloseTo(0.002, 10)
  })
})
