// The overview's and the report's requests, and the checker's, as hashes taken before topic pages were added
// (commit e0226c01). Their wording was measured on the real model: change it on purpose, and then change these.
// The checker's (every second one) were taken again when Sonnet took over the check; the writers' are the first ones.
import { createHash } from "node:crypto"
import { describe, it, expect, vi, beforeEach } from "vitest"

const createMock = vi.fn()
vi.mock("../ai/openrouter.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../ai/openrouter.js")>()),
  getOpenRouterClient: () => ({ chat: { completions: { create: createMock } } }),
}))
// Off here only: the lines these hashes were taken from count the calls ("Line from call 3."), and no passage has that number.
vi.mock("../study/numbers-and-sides.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../study/numbers-and-sides.js")>()),
  saysNewNumberOrSide: () => false,
}))

import { generateWriteUp } from "../study/generate-write-up.js"
import { course, fakeModel, RUN } from "./study-write-up-fakes.js"

const { model } = fakeModel(createMock, String)
const hash = (value: unknown) => createHash("sha256").update(JSON.stringify(value)).digest("hex").slice(0, 16)

beforeEach(() => {
  vi.resetAllMocks()
  vi.spyOn(console, "log").mockImplementation(() => {})
})

describe("requests that must stay byte-identical", () => {
  it.each([
    // Two modules, each written and checked, and the overview's whole course.
    [
      "overview",
      [
        "6548b67cae5e1c63",
        "db4fc4c0325f5cf3",
        "c315c25720396235",
        "671030fa93b6dea8",
        "2635256df50e4fcf",
        "f90042e7dd52e71d",
      ],
    ],
    ["report", ["37d9d5cb599280d7", "db4fc4c0325f5cf3", "7a2d06242dc3119d", "671030fa93b6dea8"]],
  ])("the %s's", async (kind, expected) => {
    model()
    const { client } = course(2, { kind })
    expect(await generateWriteUp(client, RUN)).toBe("ready")
    expect(createMock.mock.calls.map(([body]) => hash(body))).toEqual(expected)
  })
})
