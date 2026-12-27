// @vitest-environment node
// The web side's copies of the Study writer are made by scripts/gen-study-twins.mjs. A change to either side alone fails here.
import { readFileSync } from "node:fs"
import { it, expect, vi } from "vitest"

const createMock = vi.fn()
vi.mock("@/lib/ai/openrouter", async (original) => ({
  ...(await original<typeof import("@/lib/ai/openrouter")>()),
  getOpenRouterClient: () => ({ chat: { completions: { create: createMock } } }),
}))
vi.mock("@/functions/src/ai/openrouter", async (original) => ({
  ...(await original<typeof import("@/functions/src/ai/openrouter")>()),
  getOpenRouterClient: () => ({ chat: { completions: { create: createMock } } }),
}))

import { writeCitedLines as original } from "@/functions/src/study/write-cited"
import { writeCitedLines as copy } from "@/lib/study/write-cited"
import { TWINS, toTwin } from "@/scripts/gen-study-twins.mjs"

it("copies the writer, its rules and its checks", () => {
  expect(TWINS).toEqual([
    "citations",
    "numbers-and-sides",
    "ask-model",
    "support-check",
    "write-cited",
    "failure-reason",
    "tag-own-areas",
    "file-order",
  ])
})

it.each(TWINS)("lib/study/%s.ts is what the script makes of the original", (name) => {
  const source = readFileSync(`functions/src/study/${name}.ts`, "utf8")
  expect(readFileSync(`lib/study/${name}.ts`, "utf8")).toBe(toTwin(name, source))
})

it("changes the import paths, adds one line at the top, and nothing else", () => {
  const source = `import { a } from "../ai/anthropic.js"
import { b } from "../ai/openrouter-request.js"
import type { C } from "./citations.js"
import { setTimeout as wait } from "node:timers/promises"
const said = "./citations.js is a file"
`
  const [first, ...rest] = toTwin("x", source).split("\n")
  expect(first).toMatch(/^\/\/ GENERATED from functions\/src\/study\/x\.ts .*do not edit/)
  expect(rest.join("\n")).toBe(`import { a } from "@/lib/ai/models"
import { b } from "@/lib/ai/openrouter-request"
import type { C } from "@/lib/study/citations"
import { setTimeout as wait } from "node:timers/promises"
const said = "./citations.js is a file"
`)
})

// The copies import the web side's own models and request builder, which the script does not make.
it("sends the same requests as the original: to write, and to check", async () => {
  const passages = [{ id: "a", business_id: "b", text: "Hold for 30 seconds.", page_number: 1, start_seconds: null }]
  const args = { passages, instruction: "Answer.", sections: [{ key: "answer", about: "It." }], maxTokens: 100 }
  const say = (content: object) => ({
    choices: [{ message: { content: JSON.stringify(content) } }],
    usage: { cost: 1 },
  })
  for (const write of [original, copy]) {
    createMock
      .mockResolvedValueOnce(say({ answer: [{ text: "Hold for 30 seconds.", cites: ["P1"] }] }))
      .mockResolvedValueOnce(say({ verdicts: [{ line: 1, supported: true }] }))
    expect((await write(args)).sections[0].lines).toHaveLength(1)
  }
  const [write, check, write2, check2] = createMock.mock.calls
  expect([write2, check2]).toEqual([write, check])
})
