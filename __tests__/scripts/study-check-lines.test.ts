// @vitest-environment node
import { mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"

type Row = Record<string, unknown>
const { ask, tables, createClient } = vi.hoisted(() => {
  const tables: Record<string, Row[]> = {}
  // Reads only: there is no insert, update, upsert, delete or rpc here, so a script that tried one would throw.
  const client = {
    from(table: string) {
      const tests: ((r: Row) => boolean)[] = []
      const rows = () => tables[table].filter((r) => tests.every((t) => t(r)))
      const b = {
        select: () => b,
        eq: (c: string, v: unknown) => (tests.push((r) => r[c] === v), b),
        in: (c: string, v: unknown[]) => (tests.push((r) => v.includes(r[c])), b),
        order: () => b,
        range: () => b,
        maybeSingle: async () => ({ data: rows()[0] ?? null, error: null }),
        then: (res: (v: unknown) => unknown) => Promise.resolve({ data: rows(), error: null }).then(res),
      }
      return b
    },
  }
  return { ask: vi.fn(), tables, createClient: vi.fn(() => client) }
})
vi.mock("@supabase/supabase-js", async (original) => ({ ...(await original<object>()), createClient }))
vi.mock("../../functions/src/ai/openrouter", async (original) => ({
  ...(await original<object>()),
  getOpenRouterClient: () => ({ chat: { completions: { create: ask } } }),
}))

import { main } from "../../scripts/study-check-lines"

const own = { business_id: "biz-1", course_id: "c1" }
const reply = (content: unknown, cost: number) => ({
  choices: [{ message: { content: JSON.stringify(content) }, finish_reason: "stop" }],
  usage: { cost },
})
const WRITTEN = {
  key_ideas: [
    { text: "Hold the plank for 30 seconds.", cites: ["P1"] },
    { text: "Hold the plank for 30 seconds, then go again.", cites: ["P1", "P2"] },
  ],
  tests_and_exercises: [{ text: "Made up.", cites: ["P9"] }],
  rules_of_thumb: [{ text: "Rest one minute.", cites: ["P2"] }],
}
// Line 3 gets no verdict.
const CHECKED = {
  verdicts: [
    { line: 1, supported: true },
    { line: 2, supported: false },
  ],
}
const models = () => ask.mock.calls.map((c) => c[0].model)
const MODULE = ["--course", "c1", "--module", "m1"]

let out: string
let logged: string[]
const files = () => readdirSync(out).sort()
const read = (start: string) => readFileSync(join(out, files().findLast((f) => f.startsWith(start))!), "utf8")

beforeEach(() => {
  vi.resetAllMocks()
  out = mkdtempSync(join(tmpdir(), "study-check-"))
  logged = []
  for (const m of ["log", "warn", "error"] as const) {
    vi.spyOn(console, m).mockImplementation((...a) => void logged.push(a.join(" ")))
  }
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://anjvztjiokcgiyhobknq.supabase.co")
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "test-key")
  Object.assign(tables, {
    study_courses: [{ id: "c1", title: "Course", business_id: "biz-1" }],
    study_modules: [1, 2].map((n) => ({ ...own, id: `m${n}`, title: `Module ${n}`, position: n })),
    study_lessons: [],
    study_files: [1, 2].map((n) => ({
      ...own,
      id: `f${n}`,
      original_name: `file-${n}.pdf`,
      module_id: `m${n}`,
      lesson_id: null,
      status: "ready",
    })),
    study_chunks: [
      { ...own, id: "a", file_id: "f1", text: "Plank: hold for 30 seconds.", page_number: 4, start_seconds: null },
      { ...own, id: "b", file_id: "f1", text: "Rest one minute.", page_number: 5, start_seconds: null },
      { ...own, id: "z", file_id: "f2", text: "Another module.", page_number: 1, start_seconds: null },
    ],
  })
})
afterEach(() => {
  vi.unstubAllEnvs()
  rmSync(out, { recursive: true, force: true })
})

describe("study-check-lines", () => {
  it("refuses any database but the dev clone, before connecting", async () => {
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "https://somewhere-else.supabase.co")
    await expect(main([...MODULE, "--out", out, "--spend"])).rejects.toThrow(/DEV CLONE ONLY/)
    expect(createClient).not.toHaveBeenCalled()
    expect(ask).not.toHaveBeenCalled()
  })

  it("without --spend prints the estimate, calls no model and writes no file", async () => {
    await main([...MODULE, "--out", out])
    expect(logged.join("\n")).toMatch(/2 passages, 8 words[\s\S]*writing and checking: up to about \$0\.\d\d/)
    expect(ask).not.toHaveBeenCalled()
    expect(files()).toEqual([])
  })

  it("asks where to put the results before it spends", async () => {
    await expect(main([...MODULE, "--spend"])).rejects.toThrow(/--out/)
    expect(ask).not.toHaveBeenCalled()
  })

  it("writes the module's report: every line, its verdict, the raw answer and the full passages", async () => {
    ask.mockResolvedValueOnce(reply(WRITTEN, 0.05)).mockResolvedValueOnce(reply(CHECKED, 0.001))
    await main([...MODULE, "--out", out, "--spend"])
    expect(JSON.stringify(ask.mock.calls[0][0])).not.toContain("Another module.")

    const text = read("check-")
    expect(text).toContain(
      "4 lines: 1 kept, 3 left out (no_source 0, unknown_source 1, other_business 0, empty 0, unsupported 2)",
    )
    expect(text).toContain("Cost $0.05100")
    expect(text).toContain(JSON.stringify(CHECKED))
    expect(text.match(/^### .*/gm)).toEqual([
      "### KEPT: key_ideas, batch 1, line 1, checker: yes",
      "### LEFT OUT (unsupported): key_ideas, batch 1, line 2, checker: no",
      "### LEFT OUT (unsupported): rules_of_thumb, batch 1, line 3, checker: gave no verdict",
      "### LEFT OUT (unknown_source): tests_and_exercises, never sent to the checker",
    ])
    const second = text.split("### ")[2]
    expect(second).toContain("(file-1.pdf, page 4):\n\n~~~text\nPlank: hold for 30 seconds.\n~~~")
    expect(second).toContain("(file-1.pdf, page 5):\n\n~~~text\nRest one minute.\n~~~")
    expect(text).toContain("- invented handle P9: not one of this module's passages")
  })

  it("--lines checks the saved lines again with the checker only, in the same batches", async () => {
    ask.mockResolvedValueOnce(reply(WRITTEN, 0.05)).mockResolvedValueOnce(reply(CHECKED, 0.001))
    await main([...MODULE, "--out", out, "--spend"])
    const firstCheck = ask.mock.calls[1][0]
    const lines = join(out, files().find((f) => f.startsWith("lines-"))!)

    ask.mockClear()
    await main(["--lines", lines])
    expect(logged.join("\n")).toContain("checking only: less than $0.01")
    expect(ask).not.toHaveBeenCalled()

    ask.mockResolvedValueOnce(reply({ verdicts: [1, 2, 3].map((line) => ({ line, supported: true })) }, 0.002))
    await main(["--lines", lines, "--out", out, "--spend"])
    expect(models()).toEqual(["anthropic/claude-sonnet-5.5"])
    expect(ask.mock.calls[0][0]).toEqual(firstCheck)
    expect(files().filter((f) => f.startsWith("lines-"))).toHaveLength(1)
    expect(read("check-")).toContain("4 lines: 3 kept, 1 left out (no_source 0, unknown_source 1")
  })

  it("refuses saved lines whose passages have changed since", async () => {
    const lines = join(out, "old.json")
    writeFileSync(lines, JSON.stringify({ course: "c1", module: "m1", source_hash: "old", sections: [] }))
    await expect(main(["--lines", lines, "--out", out, "--spend"])).rejects.toThrow(/have changed/)
    expect(ask).not.toHaveBeenCalled()
  })

  it("a check that fails leaves the written lines on disk, and says what was spent", async () => {
    ask.mockResolvedValueOnce(reply(WRITTEN, 0.05)).mockRejectedValueOnce(new Error("402"))
    await expect(main([...MODULE, "--out", out, "--spend"])).rejects.toThrow("402")
    expect(files()).toHaveLength(1)
    expect(JSON.parse(read("lines-")).sections[0].lines[1].cites).toEqual(["a", "b"])
    expect(logged.join("\n")).toContain("failed after spending $0.05000")
  })

  it("shows a batch whose answer could not be trusted as such", async () => {
    ask.mockResolvedValueOnce(reply(WRITTEN, 0.05)).mockResolvedValueOnce(reply("all fine", 0.001))
    await main([...MODULE, "--out", out, "--spend"])
    const text = read("check-")
    expect(text).toContain("Batch 1, 3 lines: COULD NOT BE TRUSTED, so all were dropped")
    expect(text).toContain("line 1, checker: its answer could not be trusted")
  })
})
