import { describe, it, expect, vi, beforeEach } from "vitest"

const createMock = vi.fn()
vi.mock("../ai/openrouter.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../ai/openrouter.js")>()),
  getOpenRouterClient: () => ({ chat: { completions: { create: createMock } } }),
}))

import { tagBodyAreas, TAG_BATCH_SIZE } from "../study/tag-areas.js"

const answer = (content: string, usage: Record<string, unknown> = { prompt_tokens: 1000, completion_tokens: 100 }) => ({
  choices: [{ message: { content }, finish_reason: "stop" }],
  usage,
})

beforeEach(() => {
  vi.clearAllMocks()
  vi.spyOn(console, "warn").mockImplementation(() => {})
})

describe("tagBodyAreas", () => {
  it("asks Haiku with reasoning off and keeps known codes", async () => {
    createMock.mockResolvedValue(answer('{"0":["knee"],"1":["hip","back"]}'))
    const out = await tagBodyAreas(["a", "b"])
    expect(out.areas).toEqual([["knee"], ["hip", "back"]])
    const body = createMock.mock.calls[0][0]
    expect(body.model).toBe("anthropic/claude-haiku-5.5")
    expect(body.reasoning).toEqual({ enabled: false })
  })

  it("drops an unknown code and keeps the rest", async () => {
    createMock.mockResolvedValue(answer('{"0":["knee","spleen",42],"1":["wrist"]}'))
    expect((await tagBodyAreas(["a", "b"])).areas).toEqual([["knee"], []])
  })

  it("accepts codes in any case or with spaces, normalised to the stored code", async () => {
    createMock.mockResolvedValue(answer('{"0":["Knee"," HIP ","knee"],"1":["Shoulder"]}'))
    expect((await tagBodyAreas(["a", "b"])).areas).toEqual([["knee", "hip"], ["shoulder"]])
  })

  it("trims more than 3 codes to 3", async () => {
    createMock.mockResolvedValue(answer('{"0":["knee","ankle","hip","back","neck"]}'))
    expect((await tagBodyAreas(["a"])).areas).toEqual([["knee", "ankle", "hip"]])
  })

  it("a garbled answer gives [] for every passage in the batch, and a missing entry gives []", async () => {
    createMock.mockResolvedValueOnce(answer("Sure! Here are the tags: knee, hip"))
    expect((await tagBodyAreas(["a", "b"])).areas).toEqual([[], []])
    createMock.mockResolvedValueOnce(answer('```json\n{"1":["shoulder"]}\n```'))
    expect((await tagBodyAreas(["a", "b"])).areas).toEqual([[], ["shoulder"]])
  })

  it("sends at most 20 passages per call and numbers each batch from 0", async () => {
    expect(TAG_BATCH_SIZE).toBe(20)
    createMock.mockResolvedValue(answer('{"0":["neck"]}'))
    const texts = Array.from({ length: 45 }, (_, i) => `passage-${i}`)
    const out = await tagBodyAreas(texts)
    expect(createMock).toHaveBeenCalledTimes(3)
    const prompts = createMock.mock.calls.map((c) => c[0].messages[0].content as string)
    expect(prompts.map((p) => (p.match(/<passage n=/g) ?? []).length)).toEqual([20, 20, 5])
    expect(prompts[1]).toContain('<passage n="0">\npassage-20\n')
    expect(out.areas).toHaveLength(45)
    expect(out.areas[20]).toEqual(["neck"])
    expect(out.areas[21]).toEqual([])
  })

  it("adds up the cost, from usage.cost when given, else from tokens", async () => {
    createMock.mockResolvedValueOnce(answer("{}", { cost: 0.002 }))
    createMock.mockResolvedValueOnce(answer("{}", { prompt_tokens: 10_000, completion_tokens: 1_000 }))
    const out = await tagBodyAreas(Array.from({ length: 21 }, () => "x"))
    expect(out.costUsd).toBeCloseTo(0.002 + 0.001 + 0.0005, 10)
  })

  it("turns off the client's own tries and limits each try to 2 minutes", async () => {
    createMock.mockResolvedValue(answer('{"0":["knee"]}'))
    await tagBodyAreas(["a"])
    expect(createMock.mock.calls[0][1]).toMatchObject({ maxRetries: 0, timeout: 120_000 })
  })

  it("a failure sent inside a 200 throws with the provider's code, never 'no tags'", async () => {
    createMock.mockResolvedValue({ error: { code: 402, message: "Insufficient credits" }, usage: { cost: 0 } })
    await expect(tagBodyAreas(["a", "b"])).rejects.toMatchObject({ status: 402 })
  })

  it("an answer with nothing in it throws, never 'no tags'", async () => {
    createMock.mockResolvedValue({ usage: { cost: 0.0001 } })
    await expect(tagBodyAreas(["a"])).rejects.toMatchObject({
      message: expect.stringMatching(/nothing in it/),
      costUsd: 0.0001,
    })
  })

  it("makes no call for no passages", async () => {
    expect(await tagBodyAreas([])).toEqual({ areas: [], costUsd: 0 })
    expect(createMock).not.toHaveBeenCalled()
  })
})
