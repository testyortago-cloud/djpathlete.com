import { describe, it, expect, vi, beforeEach } from "vitest"

const createMock = vi.fn()
vi.mock("../ai/openrouter.js", async (importOriginal) => ({
  ...(await importOriginal<typeof import("../ai/openrouter.js")>()),
  getOpenRouterClient: () => ({ chat: { completions: { create: createMock } } }),
}))

import {
  generateOverview,
  NOTHING_BACKED_UP,
  NOTHING_READ,
  OVERVIEW_FAILED,
  OVERVIEW_TOOK_TOO_LONG,
  type OverviewContent,
} from "../study/generate-overview.js"
import { AI_BALANCE_EMPTY } from "../study/failure-reason.js"
import { BIZ, course, error402, fakeModel, isCheck, reply, RUN, type Row } from "./study-write-up-fakes.js"

const { written, model } = fakeModel(createMock)
const draftOf = (row: Row) => row.draft as OverviewContent
const contentOf = (row: Row) => row.content as OverviewContent

beforeEach(() => {
  vi.resetAllMocks()
  for (const m of ["log", "warn", "error"] as const) vi.spyOn(console, m).mockImplementation(() => {})
})

describe("generateOverview", () => {
  it("writes each module in order, then the course from the cited passages only, and finishes in one write", async () => {
    model()
    const { client, row, tables, queries } = course(2)
    tables.study_files.push(
      { ...tables.study_files[0], id: "f8", status: "processing" },
      { ...tables.study_files[0], id: "f9", status: "unreadable", module_id: null },
      // An upload still going, and one that stopped (6 hours old): only the first is "not read yet".
      { ...tables.study_files[0], id: "f10", status: "uploading", created_at: new Date().toISOString() },
      {
        ...tables.study_files[0],
        id: "f11",
        status: "uploading",
        created_at: new Date(Date.now() - 7 * 3_600_000).toISOString(),
      },
      { ...tables.study_files[0], id: "other", business_id: "biz-2", status: "failed" },
    )
    expect(await generateOverview(client, RUN)).toBe("ready")

    expect(written).toHaveLength(3)
    expect(written[0]).toContain("Passage 0 of file 1.")
    expect(written[0]).not.toContain("file 2")
    expect(written[1]).toContain("Passage 1 of file 2.")
    // Only P1 of each module was cited.
    expect(written[2]).toContain("Passage 0 of file 1.")
    expect(written[2]).toContain("Passage 0 of file 2.")
    expect(written[2]).not.toContain("Passage 1")

    expect(row).toMatchObject({ status: "ready", draft: null, error: null, dropped_lines: 3 })
    expect(row.model).toBe("anthropic/claude-sonnet-5.5")
    expect(row.cost_usd).toBeCloseTo(0.033, 10)
    expect(Date.parse(row.generated_at as string)).not.toBeNaN()
    const content = contentOf(row)
    // Only f8 (still being read) and f10 (an upload under way): an unreadable file is not waiting for anything, and
    // f11's upload stopped, so neither is "not read yet".
    expect(content.unread_files).toBe(2)
    expect(content.modules.map((m) => [m.module_id, m.title, m.dropped])).toEqual([
      ["m1", "Module 1", 1],
      ["m2", "Module 2", 1],
    ])
    expect(content.modules[0].sections).toEqual([
      { key: "key_ideas", lines: [{ text: "Line from call one.", cites: ["f1-0"] }] },
      { key: "tests_and_exercises", lines: [] },
      { key: "rules_of_thumb", lines: [] },
    ])
    expect(content.course).toEqual({
      sections: [
        { key: "key_ideas", lines: [{ text: "Line from call three.", cites: ["f1-0"] }] },
        { key: "rules_of_thumb", lines: [] },
      ],
      dropped: 1,
    })
    // content is written by the last write only.
    const writes = queries.filter((q) => q.op === "update")
    expect(writes.map((w) => "content" in w.payload!)).toEqual([false, false, false, true])
    for (const q of queries) expect(q.eq.business_id, q.table).toBe(BIZ)
  })

  it("logs the counts by reason for each module and for the course, and no words of the course", async () => {
    model()
    const { client } = course(2)
    await generateOverview(client, RUN)
    const logged = vi.mocked(console.log).mock.calls.map((c) => c.join(" "))
    const counts = "kept 1, left out: no_source 0, unknown_source 1, other_business 0, empty 0, unsupported 0"
    expect(logged).toEqual([
      `[study] overview out-1, module m1: ${counts}`,
      `[study] overview out-1, module m2: ${counts}`,
      `[study] overview out-1, whole course: ${counts}`,
    ])
  })

  it("asks for 12,000 tokens and the sections by name", async () => {
    model()
    await generateOverview(course(2).client, RUN)
    const bodies = createMock.mock.calls.map((c) => c[0]).filter((b) => !isCheck(b))
    expect(bodies.map((b) => b.max_tokens)).toEqual([12_000, 12_000, 12_000])
    expect(bodies.map((b) => b.response_format.json_schema.schema.required)).toEqual([
      ["key_ideas", "tests_and_exercises", "rules_of_thumb"],
      ["key_ideas", "tests_and_exercises", "rules_of_thumb"],
      ["key_ideas", "rules_of_thumb"],
    ])
    const limits = (b: { messages: { content: string }[] }) => b.messages[0].content.match(/Up to \d+ lines/g)
    expect(bodies.map(limits)).toEqual([
      ["Up to 12 lines", "Up to 16 lines", "Up to 8 lines"],
      ["Up to 12 lines", "Up to 16 lines", "Up to 8 lines"],
      ["Up to 12 lines", "Up to 8 lines"],
    ])
  })

  it("files in no module form a last group, and a module with no passages costs nothing", async () => {
    model()
    const { client, row, tables } = course(3)
    tables.study_files[0].module_id = null
    tables.study_chunks.splice(2, 2) // file 2's
    expect(await generateOverview(client, RUN)).toBe("ready")
    expect(contentOf(row).modules.map((m) => [m.module_id, m.title])).toEqual([
      ["m3", "Module 3"],
      [null, "Other files"],
    ])
    expect(written).toHaveLength(3)
  })

  it("402 on module 3 of 5: modules 1 and 2 are kept, content is untouched, and Try again pays for the rest only", async () => {
    const old = { modules: [], course: null, unread_files: 0 }
    const { client, row } = course(5, { content: old })
    model((n) => {
      if (n === 3) throw error402()
    })
    expect(await generateOverview(client, RUN)).toBe("failed")
    expect(row).toMatchObject({ status: "failed", error: AI_BALANCE_EMPTY, content: old, dropped_lines: 2 })
    expect(row.generated_at).toBeNull()
    expect(draftOf(row).modules.map((m) => m.module_id)).toEqual(["m1", "m2"])
    expect(row.cost_usd).toBeCloseTo(0.022, 10)

    Object.assign(row, { status: "queued", run_token: "run-2" })
    model()
    expect(await generateOverview(client, { ...RUN, runToken: "run-2" })).toBe("ready")
    expect(written).toHaveLength(4)
    expect(written[0]).toContain("file 3.")
    expect(written[1]).toContain("file 4.")
    expect(written[2]).toContain("file 5.")
    expect(contentOf(row).modules.map((m) => m.module_id)).toEqual(["m1", "m2", "m3", "m4", "m5"])
    expect(row.dropped_lines).toBe(6)
    expect(row.cost_usd).toBeCloseTo(0.022 + 0.044, 10)
  })

  it("writes a module again when its passages changed, keeps the others, and uses a module's new name", async () => {
    const { client, row, tables } = course(3)
    model((n) => {
      if (n === 3) throw error402()
    })
    await generateOverview(client, RUN)
    Object.assign(row, { status: "queued", run_token: "run-2" })
    tables.study_chunks.find((c) => c.id === "f1-1")!.id = "f1-new"
    tables.study_modules[1].title = "Renamed"
    model((n) => {
      if (n === 2) throw error402()
    })
    expect(await generateOverview(client, { ...RUN, runToken: "run-2" })).toBe("failed")
    expect(written[0]).toContain("file 1.")
    expect(written[1]).toContain("file 3.")
    expect(draftOf(row).modules.map((m) => m.title)).toEqual(["Module 1", "Renamed"])
  })

  it("records what a failed call had already cost, and the plain sentence for an unknown error", async () => {
    const { client, row } = course(1)
    createMock
      .mockResolvedValueOnce(
        reply({ key_ideas: [{ text: "A.", cites: ["P1"] }], tests_and_exercises: [], rules_of_thumb: [] }, 0.01),
      )
      .mockRejectedValueOnce(new Error("socket hang up"))
    expect(await generateOverview(client, RUN)).toBe("failed")
    expect(row).toMatchObject({ error: OVERVIEW_FAILED, cost_usd: 0.01 })
  })

  it("a second delivery of the same task makes no model call", async () => {
    model()
    const { client } = course(2)
    const [a, b] = await Promise.all([generateOverview(client, RUN), generateOverview(client, RUN)])
    expect([a, b].sort()).toEqual(["ready", "skipped"])
    expect(written).toHaveLength(3)
    expect(await generateOverview(client, RUN)).toBe("skipped")
    expect(written).toHaveLength(3)
  })

  it("never starts another business's row, or a run that was replaced", async () => {
    model()
    const { client, row } = course(2)
    expect(await generateOverview(client, { ...RUN, businessId: "biz-2" })).toBe("skipped")
    expect(await generateOverview(client, { ...RUN, runToken: "older" })).toBe("skipped")
    expect(row.status).toBe("queued")
    expect(createMock).not.toHaveBeenCalled()
  })

  it("a run replaced while writing stops before the next call and writes nothing", async () => {
    const { client, row } = course(3)
    model((n) => {
      if (n === 2) Object.assign(row, { status: "generating", run_token: "run-2", draft: null, cost_usd: 0 })
    })
    expect(await generateOverview(client, RUN)).toBe("skipped")
    expect(written).toHaveLength(2)
    expect(row).toMatchObject({ status: "generating", run_token: "run-2", draft: null, content: null, cost_usd: 0 })
  })

  it("a run the reaper already failed writes nothing more", async () => {
    const { client, row } = course(3)
    model((n) => {
      if (n === 2) row.status = "failed"
    })
    expect(await generateOverview(client, RUN)).toBe("skipped")
    expect(written).toHaveLength(2)
    expect(draftOf(row).modules).toHaveLength(1)
  })

  it("skips the course overview when only one module has lines", async () => {
    const { client, row } = course(2)
    model((n) => n === 2 && reply({ key_ideas: [], tests_and_exercises: [], rules_of_thumb: [] }, 0.01))
    expect(await generateOverview(client, RUN)).toBe("ready")
    expect(written).toHaveLength(2)
    expect(contentOf(row).course).toBeNull()
    expect(contentOf(row).modules).toHaveLength(2)
  })

  it("ends failed when not one line survived, and Try again then starts over", async () => {
    const { client, row } = course(2)
    const nothing = { key_ideas: [{ text: "A.", cites: ["P9"] }], tests_and_exercises: [], rules_of_thumb: [] }
    model(() => reply(nothing, 0.01))
    expect(await generateOverview(client, RUN)).toBe("failed")
    expect(row).toMatchObject({
      error: NOTHING_BACKED_UP,
      content: null,
      draft: null,
      dropped_lines: 2,
      cost_usd: 0.02,
    })

    Object.assign(row, { status: "queued", run_token: "run-2" })
    model()
    expect(await generateOverview(client, { ...RUN, runToken: "run-2" })).toBe("ready")
    expect(written).toHaveLength(3)
  })

  it("with no file ready any more, says so, calls no model and keeps the draft", async () => {
    model()
    const draft = { modules: [], course: null, unread_files: 0 }
    const { client, row, tables } = course(2, { draft, cost_usd: 0.05 })
    for (const f of tables.study_files) f.status = "processing"
    expect(await generateOverview(client, RUN)).toBe("failed")
    expect(row).toMatchObject({ status: "failed", error: NOTHING_READ, draft, cost_usd: 0.05 })
    expect(createMock).not.toHaveBeenCalled()
  })

  it("when the failed save fails too, logs the row and what was spent since the last save", async () => {
    const { client } = course(2, {}, (q) => (q.payload?.status === "failed" ? "database gone" : undefined))
    model((n) => {
      if (n === 2) throw Object.assign(new Error("boom"), { costUsd: 0.007 })
    })
    await expect(generateOverview(client, RUN)).rejects.toThrow("database gone")
    // Module 1's $0.011 was saved with its draft, so it is not counted as lost.
    expect(console.error).toHaveBeenLastCalledWith(expect.stringMatching(/out-1.*\$0\.00700/))
  })

  it("stops a call that is under way at the time limit and keeps the draft", async () => {
    const { client, row } = course(3)
    model((n, signal) => {
      if (n < 2) return undefined
      return new Promise((_, reject) => signal!.addEventListener("abort", () => reject(new Error("aborted"))))
    })
    expect(await generateOverview(client, RUN, 60)).toBe("failed")
    expect(written).toHaveLength(2)
    expect(row.error).toBe(OVERVIEW_TOOK_TOO_LONG)
    expect(draftOf(row).modules).toHaveLength(1)
    expect(row.cost_usd).toBeCloseTo(0.011, 10)
  })

  it("starts no further module once the time is up", async () => {
    const { client, row } = course(3)
    // This call ignores the signal and answers late; its module is paid for, so it is kept.
    model((n) => (n === 1 ? new Promise((r) => setTimeout(r, 60)) : undefined))
    expect(await generateOverview(client, RUN, 20)).toBe("failed")
    expect(written).toHaveLength(1)
    expect(row.error).toBe(OVERVIEW_TOOK_TOO_LONG)
  })
})
