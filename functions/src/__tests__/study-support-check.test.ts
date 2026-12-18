import { describe, it, expect, vi, beforeEach } from "vitest"

const createMock = vi.fn()
vi.mock("../ai/openrouter.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../ai/openrouter.js")>()),
  getOpenRouterClient: () => ({ chat: { completions: { create: createMock } } }),
}))

import { checkSupport, SUPPORT_BATCH_SIZE } from "../study/support-check.js"

const passages = new Map([
  ["a", { text: "Hold the plank for 30 seconds." }],
  ["b", { text: "Rest one minute between sets." }],
])
const line = (text: string, ...cites: string[]) => ({ text, cites })
const answer = (content: string, usage: Record<string, unknown> = { cost: 0.001 }) => ({
  choices: [{ message: { content }, finish_reason: "stop" }],
  usage,
})
const allTrue = (n: number) => JSON.stringify(Object.fromEntries(Array.from({ length: n }, (_, i) => [i + 1, true])))
const sent = (call = 0) => createMock.mock.calls[call][0].messages[1].content as string

beforeEach(() => {
  vi.resetAllMocks()
  vi.spyOn(console, "warn").mockImplementation(() => {})
})

describe("checkSupport", () => {
  it("drops the line the model says no to, and keeps the others in order", async () => {
    createMock.mockResolvedValue(answer('{"1":true,"2":false,"3":true}'))
    const lines = [line("one", "a"), line("two", "a"), line("three", "b")]
    const out = await checkSupport(lines, passages)
    expect(out.kept).toEqual([lines[0], lines[2]])
    expect(out.dropped).toEqual([{ line: lines[1], reason: "unsupported" }])
  })

  it("drops a line with no verdict, or one that is not a plain true", async () => {
    createMock.mockResolvedValue(answer('{"1":true,"3":"true","4":1}'))
    const lines = [line("one", "a"), line("two", "a"), line("three", "a"), line("four", "a")]
    const out = await checkSupport(lines, passages)
    expect(out.kept).toEqual([lines[0]])
    expect(out.dropped.map((d) => d.line.text)).toEqual(["two", "three", "four"])
  })

  it("drops only the batch whose answer is garbled", async () => {
    createMock.mockResolvedValueOnce(answer("All of them look fine.")).mockResolvedValueOnce(answer(allTrue(1)))
    const lines = Array.from({ length: SUPPORT_BATCH_SIZE + 1 }, (_, i) => line(`line ${i}`, "a"))
    const out = await checkSupport(lines, passages)
    expect(out.kept).toEqual([lines[SUPPORT_BATCH_SIZE]])
    expect(out.dropped).toHaveLength(SUPPORT_BATCH_SIZE)
  })

  it("sends 15 lines a call, numbered from 1 in each", async () => {
    createMock.mockImplementation(async () => answer(allTrue(15)))
    const lines = Array.from({ length: 32 }, (_, i) => line(`line ${i}`, "a"))
    expect((await checkSupport(lines, passages)).kept).toHaveLength(32)
    expect(createMock.mock.calls.map((_, i) => (sent(i).match(/<line n=/g) ?? []).length)).toEqual([15, 15, 2])
    expect(sent(1)).toContain('<line n="1">\n<text>line 15</text>')
  })

  it("sends each line with the full text of its own passages, to Haiku with reasoning off", async () => {
    createMock.mockResolvedValue(answer(allTrue(2)))
    await checkSupport([line("one", "a", "b"), line("two", "b")], passages)
    const [first, second] = sent().split("</line>")
    expect(first).toContain("Hold the plank for 30 seconds.")
    expect(first).toContain("Rest one minute between sets.")
    expect(second).not.toContain("plank")
    const body = createMock.mock.calls[0][0]
    expect(body.model).toBe("anthropic/claude-haiku-5.5")
    expect(body.reasoning).toEqual({ enabled: false })
  })

  it("tells the model that a changed number, side, dose, time or body part is not supported", async () => {
    createMock.mockResolvedValue(answer(allTrue(1)))
    await checkSupport([line("one", "a")], passages)
    const system = createMock.mock.calls[0][0].messages[0].content as string
    for (const word of ["number", "side", "dose", "time", "body part", "never supported"])
      expect(system).toContain(word)
  })

  it("drops a line whose passage is missing, or that has none, without asking about it", async () => {
    const out = await checkSupport([line("one", "a", "gone"), line("two")], passages)
    expect(out).toMatchObject({ kept: [], costUsd: 0 })
    expect(out.dropped.map((d) => d.reason)).toEqual(["unsupported", "unsupported"])
    expect(createMock).not.toHaveBeenCalled()
  })

  it("throws on a 402, with the status and what the earlier batch cost", async () => {
    createMock
      .mockResolvedValueOnce(answer(allTrue(15), { cost: 0.002 }))
      .mockRejectedValueOnce(Object.assign(new Error("402 Insufficient credits"), { status: 402 }))
    const lines = Array.from({ length: 16 }, () => line("x", "a"))
    await expect(checkSupport(lines, passages)).rejects.toMatchObject({ status: 402, costUsd: 0.002 })
  })

  it("throws when the provider's failure comes inside a 200 answer", async () => {
    createMock.mockResolvedValue({ error: { code: 402, message: "Insufficient credits" } })
    await expect(checkSupport([line("one", "a")], passages)).rejects.toMatchObject({ status: 402 })
  })

  it("adds up the cost, from usage.cost when given, else from tokens", async () => {
    createMock
      .mockResolvedValueOnce(answer(allTrue(15), { cost: 0.002 }))
      .mockResolvedValueOnce(answer(allTrue(1), { prompt_tokens: 10_000, completion_tokens: 1_000 }))
    const out = await checkSupport(
      Array.from({ length: 16 }, () => line("x", "a")),
      passages,
    )
    expect(out.costUsd).toBeCloseTo(0.002 + 0.001 + 0.0005, 10)
  })
})
