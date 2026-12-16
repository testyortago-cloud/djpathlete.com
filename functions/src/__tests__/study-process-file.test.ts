import { describe, it, expect, vi, beforeEach } from "vitest"
import type { SupabaseClient } from "@supabase/supabase-js"
import { processStudyFile, type StudyReader } from "../study/process-file.js"
import { StudyReadError } from "../study/failure-reason.js"

const BIZ = "22222222-2222-2222-2222-222222222222"
const OTHER = "33333333-3333-3333-3333-333333333333"
const FILE = "00000000-0000-0000-0000-0000000000f1"

type Call = { table: string; op: string; payload?: unknown; filters: [string, string, unknown][] }

/** A Supabase stand-in that records every call with its arguments and answers selects with `row`. */
function fakeDb(row: Record<string, unknown> | null) {
  const calls: Call[] = []
  const client = {
    from(table: string) {
      const call: Call = { table, op: "", filters: [] }
      calls.push(call)
      const b = {
        select: () => ((call.op ||= "select"), b),
        update: (payload: unknown) => ((call.op = "update"), (call.payload = payload), b),
        eq: (col: string, val: unknown) => (call.filters.push(["eq", col, val]), b),
        maybeSingle: async () => ({ data: row, error: null }),
        then: (res: (v: unknown) => unknown) => Promise.resolve({ data: null, error: null }).then(res),
      }
      return b
    },
  }
  return { client: client as unknown as SupabaseClient, calls, writes: () => calls.filter((c) => c.op !== "select") }
}

const row = (extra: Record<string, unknown> = {}) => ({
  id: FILE,
  business_id: BIZ,
  course_id: "c",
  kind: "pdf",
  status: "processing",
  storage_path: "p",
  source_url: null,
  original_name: "a.pdf",
  mime: "application/pdf",
  ...extra,
})

const run = (db: ReturnType<typeof fakeDb>, readers: Partial<Record<string, StudyReader>>) =>
  processStudyFile(db.client, { businessId: BIZ, fileId: FILE }, readers)

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => {})
  vi.spyOn(console, "error").mockImplementation(() => {})
})

/** Every write is scoped to this business and this file. */
function expectScoped(db: ReturnType<typeof fakeDb>) {
  for (const w of db.writes()) {
    expect(w.table).toBe("study_files")
    expect(w.filters).toContainEqual(["eq", "business_id", BIZ])
    expect(w.filters).toContainEqual(["eq", "id", FILE])
  }
}

describe("processStudyFile", () => {
  it("skips a file from another business and writes nothing", async () => {
    const db = fakeDb(row({ business_id: OTHER }))
    const reader = vi.fn()
    expect(await run(db, { pdf: reader })).toBe("skipped")
    expect(db.writes()).toHaveLength(0)
    expect(reader).not.toHaveBeenCalled()
  })

  it("skips a missing file and writes nothing", async () => {
    const db = fakeDb(null)
    expect(await run(db, {})).toBe("skipped")
    expect(db.writes()).toHaveLength(0)
  })

  it("skips a file that is not processing (a duplicate task does nothing)", async () => {
    const db = fakeDb(row({ status: "ready" }))
    const reader = vi.fn()
    expect(await run(db, { pdf: reader })).toBe("skipped")
    expect(db.writes()).toHaveLength(0)
    expect(reader).not.toHaveBeenCalled()
  })

  it("fails a kind with no reader, with the exact text", async () => {
    const db = fakeDb(row())
    expect(await run(db, {})).toBe("failed")
    expect(db.writes()).toHaveLength(1)
    expect(db.writes()[0].payload).toMatchObject({
      status: "failed",
      status_reason: "This kind of file can't be read yet.",
    })
    expect((db.writes()[0].payload as { processed_at: string }).processed_at).toEqual(expect.any(String))
    expectScoped(db)
  })

  it("marks a file with under 50 words unreadable", async () => {
    const db = fakeDb(row())
    expect(await run(db, { pdf: async () => ({ words: 10 }) })).toBe("unreadable")
    expect(db.writes()[0].payload).toMatchObject({
      status: "unreadable",
      status_reason: "We couldn't find readable text in this file.",
    })
    expectScoped(db)
  })

  it("marks a file with enough words ready, clears the reason and sets processed_at", async () => {
    const db = fakeDb(row())
    const reader = vi.fn(async () => ({ words: 200 }))
    expect(await run(db, { pdf: reader })).toBe("ready")
    expect(reader).toHaveBeenCalledWith({ supabase: db.client, file: expect.objectContaining({ id: FILE }) })
    const p = db.writes()[0].payload as Record<string, unknown>
    expect(p).toMatchObject({ status: "ready", status_reason: null })
    expect(Number.isNaN(Date.parse(p.processed_at as string))).toBe(false)
    expectScoped(db)
  })

  it("an empty AI balance (402) fails with the top-up text", async () => {
    const db = fakeDb(row())
    const err = Object.assign(new Error("402 Insufficient credits"), { status: 402 })
    expect(await run(db, { pdf: async () => Promise.reject(err) })).toBe("failed")
    expect(db.writes()[0].payload).toMatchObject({
      status: "failed",
      status_reason: "The AI balance is empty. Top it up, then press Try again.",
    })
    expectScoped(db)
  })

  it("a 402 wrapped as another error's cause is still the balance", async () => {
    const db = fakeDb(row())
    const err = new Error("OpenRouter failed", { cause: { status: 402 } })
    await run(db, { pdf: async () => Promise.reject(err) })
    expect((db.writes()[0].payload as { status_reason: string }).status_reason).toBe(
      "The AI balance is empty. Top it up, then press Try again.",
    )
  })

  it("a reader's own StudyReadError message is shown as is", async () => {
    const db = fakeDb(row())
    await run(db, { pdf: async () => Promise.reject(new StudyReadError("This file is damaged.")) })
    expect((db.writes()[0].payload as { status_reason: string }).status_reason).toBe("This file is damaged.")
  })

  it("any other error stores the generic text, never the raw message", async () => {
    const db = fakeDb(row())
    const err = new Error("ECONNRESET at socket 0xdeadbeef")
    expect(await run(db, { pdf: async () => Promise.reject(err) })).toBe("failed")
    const p = db.writes()[0].payload as { status_reason: string }
    expect(p.status_reason).toBe("Something went wrong reading this file. Press Try again.")
    expect(JSON.stringify(db.writes())).not.toContain("ECONNRESET")
    expect(console.error).toHaveBeenCalled()
    expectScoped(db)
  })
})
