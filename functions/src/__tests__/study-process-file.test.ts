import { describe, it, expect, vi, beforeEach } from "vitest"
import { processStudyFile, type StudyReader } from "../study/process-file.js"
import { StudyReadError } from "../study/failure-reason.js"
import { fakeDb } from "./study-fakes.js"

// Indexing has its own suite (study-index-file.test.ts); here it is a stand-in, so no Storage or AI is touched.
vi.mock("../study/index-file.js", () => ({
  indexStudyFile: vi.fn(async () => ({ passages: 3, costUsd: 0.001 })),
  clearStudyChunks: vi.fn(async () => {}),
}))

const BIZ = "22222222-2222-2222-2222-222222222222"
const OTHER = "33333333-3333-3333-3333-333333333333"
const FILE = "00000000-0000-0000-0000-0000000000f1"

const row = (extra: Record<string, unknown> = {}) => ({
  id: FILE,
  business_id: BIZ,
  course_id: "c",
  kind: "pdf",
  status: "processing",
  processing_started_at: null,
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
    expect(db.writes()).toHaveLength(2)
    expect(db.final().payload).toMatchObject({
      status: "failed",
      status_reason: "This kind of file can't be read yet.",
    })
    expect((db.final().payload as { processed_at: string }).processed_at).toEqual(expect.any(String))
    expectScoped(db)
  })

  it("marks a file with under 50 words unreadable", async () => {
    const db = fakeDb(row())
    expect(await run(db, { pdf: async () => ({ words: 10 }) })).toBe("unreadable")
    expect(db.final().payload).toMatchObject({
      status: "unreadable",
      status_reason: "We couldn't find enough text to read in this file. Add a copy that is easier to read.",
    })
    expectScoped(db)
  })

  it("marks a file with enough words ready, clears the reason and sets processed_at", async () => {
    const db = fakeDb(row())
    const reader = vi.fn(async () => ({ words: 200 }))
    expect(await run(db, { pdf: reader })).toBe("ready")
    expect(reader).toHaveBeenCalledWith({
      supabase: db.client,
      file: expect.objectContaining({ id: FILE }),
      startedAt: expect.any(Number),
    })
    const p = db.final().payload as Record<string, unknown>
    expect(p).toMatchObject({ status: "ready", status_reason: null })
    expect(Number.isNaN(Date.parse(p.processed_at as string))).toBe(false)
    expectScoped(db)
  })

  it("an empty AI balance (402) fails with the top-up text", async () => {
    const db = fakeDb(row())
    const err = Object.assign(new Error("402 Insufficient credits"), { status: 402 })
    expect(await run(db, { pdf: async () => Promise.reject(err) })).toBe("failed")
    expect(db.final().payload).toMatchObject({
      status: "failed",
      status_reason: "The AI balance is empty. Top it up, then press Try again.",
    })
    expectScoped(db)
  })

  it("a 402 wrapped as another error's cause is still the balance", async () => {
    const db = fakeDb(row())
    const err = new Error("OpenRouter failed", { cause: { status: 402 } })
    await run(db, { pdf: async () => Promise.reject(err) })
    expect((db.final().payload as { status_reason: string }).status_reason).toBe(
      "The AI balance is empty. Top it up, then press Try again.",
    )
  })

  it("a reader's own StudyReadError message is shown as is", async () => {
    const db = fakeDb(row())
    await run(db, { pdf: async () => Promise.reject(new StudyReadError("This file is damaged.")) })
    expect((db.final().payload as { status_reason: string }).status_reason).toBe("This file is damaged.")
  })

  it("any other error stores the generic text, never the raw message", async () => {
    const db = fakeDb(row())
    const err = new Error("ECONNRESET at socket 0xdeadbeef")
    expect(await run(db, { pdf: async () => Promise.reject(err) })).toBe("failed")
    const p = db.final().payload as { status_reason: string }
    expect(p.status_reason).toBe("Something went wrong reading this file. Press Try again.")
    expect(JSON.stringify(db.writes())).not.toContain("ECONNRESET")
    expect(JSON.stringify(db.state.row)).not.toContain("ECONNRESET")
    expect(console.error).toHaveBeenCalled()
    expectScoped(db)
  })

  it("stamps processing_started_at only while processing and not yet started, then guards the outcome on it", async () => {
    const db = fakeDb(row())
    await run(db, { pdf: async () => ({ words: 200 }) })
    const [stamp, outcome] = db.writes()
    const token = (stamp.payload as { processing_started_at: string }).processing_started_at
    expect(Number.isNaN(Date.parse(token))).toBe(false)
    expect(stamp.filters).toEqual(
      expect.arrayContaining([
        ["eq", "status", "processing"],
        ["is", "processing_started_at", null],
      ]),
    )
    expect(outcome.filters).toEqual(
      expect.arrayContaining([
        ["eq", "status", "processing"],
        ["eq", "processing_started_at", token],
      ]),
    )
    expect(db.state.row).toMatchObject({ status: "ready", processing_started_at: token })
  })

  it("a second task on a file another task already started is skipped, with no reader call", async () => {
    const db = fakeDb(row({ processing_started_at: "2026-12-16T10:00:00.000Z" }))
    const reader = vi.fn(async () => ({ words: 200 }))
    expect(await run(db, { pdf: reader })).toBe("skipped")
    expect(reader).not.toHaveBeenCalled()
    expect(db.state.row).toMatchObject({ status: "processing", processing_started_at: "2026-12-16T10:00:00.000Z" })
  })

  it("two tasks on the same file: the second is skipped and the reader runs once", async () => {
    const db = fakeDb(row())
    const reader = vi.fn(async () => ({ words: 200 }))
    expect(await run(db, { pdf: reader })).toBe("ready")
    db.state.row!.status = "processing" // as if still running when the duplicate arrives
    expect(await run(db, { pdf: reader })).toBe("skipped")
    expect(reader).toHaveBeenCalledTimes(1)
  })

  it("the outcome is not written when the file was reset (Try again) while this run was reading", async () => {
    const db = fakeDb(row())
    const reader = vi.fn(async () => {
      // Try again re-claims the file: processing, a new queue time, started_at back to null.
      Object.assign(db.state.row!, { processing_started_at: null, status_reason: null })
      return { words: 200 }
    })
    expect(await run(db, { pdf: reader })).toBe("skipped")
    expect(db.state.row).toMatchObject({ status: "processing", processing_started_at: null })
    expect(db.state.row!.processed_at).toBeUndefined()
  })

  it("an image is unreadable only under 5 words", async () => {
    const db = fakeDb(row({ kind: "image" }))
    expect(await run(db, { image: async () => ({ words: 4, pageCount: 1 }) })).toBe("unreadable")
    const db2 = fakeDb(row({ kind: "image" }))
    expect(await run(db2, { image: async () => ({ words: 5, pageCount: 1 }) })).toBe("ready")
    // The 50-word bar still holds for every other kind.
    const db3 = fakeDb(row())
    expect(await run(db3, { pdf: async () => ({ words: 5, pageCount: 1 }) })).toBe("unreadable")
  })

  it("writes the reader's page count in the token-guarded final write", async () => {
    const db = fakeDb(row())
    await run(db, { pdf: async () => ({ words: 200, pageCount: 7 }) })
    const [stamp, outcome] = db.writes()
    const token = (stamp.payload as { processing_started_at: string }).processing_started_at
    expect(outcome.payload).toMatchObject({ status: "ready", page_count: 7 })
    expect(outcome.filters).toEqual(
      expect.arrayContaining([
        ["eq", "business_id", BIZ],
        ["eq", "id", FILE],
        ["eq", "status", "processing"],
        ["eq", "processing_started_at", token],
      ]),
    )
    expect(db.state.row).toMatchObject({ page_count: 7 })
  })

  it("a document's null page count is written as null; a failed read leaves page_count alone", async () => {
    const db = fakeDb(row({ kind: "document", page_count: 3 }))
    await run(db, { document: async () => ({ words: 200, pageCount: null }) })
    expect(db.final().payload).toMatchObject({ page_count: null })
    const db2 = fakeDb(row({ page_count: 3 }))
    await run(db2, { pdf: async () => Promise.reject(new Error("x")) })
    expect(db2.final().payload).not.toHaveProperty("page_count")
  })
})
