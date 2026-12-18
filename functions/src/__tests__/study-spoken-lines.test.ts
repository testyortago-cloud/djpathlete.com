import { describe, it, expect, vi, beforeEach } from "vitest"

const createMock = vi.fn()
vi.mock("../ai/openrouter.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../ai/openrouter.js")>()),
  getOpenRouterClient: () => ({ chat: { completions: { create: createMock } } }),
}))

import { costOfError } from "../study/ask-model.js"
import { keepsFacts, toSpokenLines } from "../study/spoken-lines.js"
import { error402, reply } from "./study-write-up-fakes.js"

const passages = new Map([
  ["p1", { text: "Do 2 sets of 10 on the left." }],
  ["p2", { text: "Hold for 30 seconds." }],
])
const LINES = [
  { text: "Do 2×10 on the left.", cites: ["p1"] },
  { text: "Hold ≤30 s.", cites: ["p2"] },
]
const GOOD = [
  { line: 1, text: "Do two times 10 on the left." },
  { line: 2, text: "Hold for at most 30 seconds." },
]
const isCheck = (body: { messages: { content: string }[] }) => body.messages[0].content.includes("You check lines")

/** What the rewriting answers, and the line numbers the check says no to. */
function model(lines: unknown, refused: number[] = []) {
  createMock.mockImplementation(async (body) => {
    if (!isCheck(body)) return reply({ lines }, 0.002)
    const n = (body.messages[1].content.match(/<line n=/g) ?? []).length
    const verdicts = Array.from({ length: n }, (_, i) => ({ line: i + 1, supported: !refused.includes(i + 1) }))
    return reply({ verdicts }, 0.001)
  })
}
const speak = () => toSpokenLines(LINES, passages)

beforeEach(() => {
  vi.resetAllMocks()
  vi.spyOn(console, "warn").mockImplementation(() => {})
})

describe("keepsFacts", () => {
  it.each([
    ["2×10 at 70%", "two times 10 at 70 percent", true],
    ["Hold 25 s", "Hold for twenty-five seconds", true],
    ["8–12 reps", "8 to 12 reps", true],
    ["1,200 people", "1200 people", true],
    ["Load the hip.", "One way is to load the hip.", true],
    ["3 sets of 10", "3 sets of 12", false],
    ["3 sets of 10 at 70%", "3 sets of 10", false],
    ["Hold 0.5 s", "Hold for 5 seconds", false],
    ["Load the hip.", "Load the hip 3 times.", false],
    ["The left hip", "The right hip", false],
    ["The left hip", "The hip", false],
    ["3 sets of 3 reps", "3 sets", false],
    ["Hold 10 s, 10 reps", "Hold for 10 seconds", false],
    ["3 sets of 3 reps", "3 sets of three reps", true],
    ["Hold 10 s", "Hold for 10 seconds, then another 10", false],
    ["1 set of 1 rep", "1 set", false],
    ["Left knee bent, left foot flat", "Left knee bent, foot flat", false],
  ])("%s, said as %s: %s", (line, spoken, kept) => {
    expect(keepsFacts(line, spoken)).toBe(kept)
  })
})

describe("toSpokenLines", () => {
  it("asks once, without reasoning, then checks each new line against its own passages", async () => {
    model(GOOD)
    expect(await speak()).toEqual({ lines: GOOD.map((l) => l.text), fallbacks: 0, costUsd: expect.closeTo(0.003, 10) })
    expect(createMock).toHaveBeenCalledTimes(2)
    const body = createMock.mock.calls[0][0]
    expect(body.model).toContain("haiku")
    expect(body.reasoning).toEqual({ enabled: false })
    expect(body.messages[1].content).toContain("Do 2 sets of 10 on the left.")
  })

  it("a line the check refuses falls back to the report's own", async () => {
    model(GOOD, [2])
    expect(await speak()).toMatchObject({ lines: [GOOD[0].text, "Hold ≤30 s."], fallbacks: 1 })
  })

  it("a changed number falls back, though the check would have let it through", async () => {
    model([GOOD[0], { line: 2, text: "Hold for at most 13 seconds." }])
    expect(await speak()).toMatchObject({ lines: [GOOD[0].text, "Hold ≤30 s."], fallbacks: 1 })
  })

  it.each([
    ["a missing line", [GOOD[0]], LINES.map((l) => l.text), 2],
    ["an empty line", [GOOD[0], { line: 2, text: "  " }], [GOOD[0].text, "Hold ≤30 s."], 1],
    ["too many lines", [...GOOD, { line: 3, text: "More." }], LINES.map((l) => l.text), 2],
    ["one number twice", [GOOD[0], { ...GOOD[1], line: 1 }], LINES.map((l) => l.text), 2],
    ["nothing to read", "broken", LINES.map((l) => l.text), 2],
  ])("%s falls back", async (_name, answer, lines, fallbacks) => {
    model(answer)
    expect(await speak()).toMatchObject({ lines, fallbacks })
  })

  it("two lines joined into one move every later line, so the whole chapter falls back", async () => {
    const all = ["Warm up well.", "Load it slowly.", "Stop when it hurts.", "Rest well."]
    const said = ["Warm up well.", "Load it slowly, and stop when it hurts.", "Rest well."]
    model(said.map((text, i) => ({ line: i + 1, text })))
    const out = await toSpokenLines(
      all.map((text) => ({ text, cites: ["p1"] })),
      passages,
    )
    expect(out).toMatchObject({ lines: all, fallbacks: 4 })
  })

  it("a new line with a number that its passages do not have falls back, whatever the check would say", async () => {
    // The report's own line has the 3 too, so it is not the count of facts that refuses it.
    const lines = [{ text: "Hold 3 times.", cites: ["p2"] }]
    model([{ line: 1, text: "Hold it 3 times." }])
    expect(await toSpokenLines(lines, passages)).toMatchObject({ lines: ["Hold 3 times."], fallbacks: 1 })
  })

  it("a line already right for the ear is not checked again, and is no fallback", async () => {
    model(LINES.map((l, i) => ({ line: i + 1, text: l.text })))
    expect(await speak()).toMatchObject({ lines: LINES.map((l) => l.text), fallbacks: 0 })
    expect(createMock).toHaveBeenCalledTimes(1)
  })

  it("a line whose source was removed keeps the report's words", async () => {
    model(GOOD)
    const out = await toSpokenLines([LINES[0], { ...LINES[1], cites: ["gone"] }], passages)
    expect(out).toMatchObject({ lines: [GOOD[0].text, "Hold ≤30 s."], fallbacks: 1 })
  })

  it("a check that cannot be paid for throws with what the rewriting cost", async () => {
    createMock.mockImplementation(async (body) => {
      if (isCheck(body)) throw error402()
      return reply({ lines: GOOD }, 0.002)
    })
    const err = await speak().catch((e) => e)
    expect(err.status).toBe(402)
    expect(costOfError(err)).toBeCloseTo(0.002, 10)
  })
})
