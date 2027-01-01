// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest"
import {
  createStudyRecorder,
  expectAllScoped,
  firstArg,
  hasOp,
  type RecordedQuery,
  type Reply,
} from "../../helpers/study-recorder"

const BIZ = "11111111-1111-1111-1111-111111111111"
const COURSE = "00000000-0000-0000-0000-0000000000c1"
const F1 = "00000000-0000-0000-0000-0000000000d1"
const FOREIGN = "00000000-0000-0000-0000-0000000000ff"
let rec: ReturnType<typeof createStudyRecorder>
let reply: (q: RecordedQuery) => Reply

vi.mock("@/lib/supabase", () => ({ createServiceRoleClient: () => rec.client }))

import {
  listStudyFiles,
  listStudyFileSummaries,
  getStudyFile,
  createStudyFile,
  updateStudyFile,
  deleteStudyFile,
  claimStudyFilesForProcessing,
} from "@/lib/db/study-files"

beforeEach(() => {
  reply = () => ({ data: { id: F1 }, error: null })
  rec = createStudyRecorder((q) => reply(q))
})

describe("study-files DAL", () => {
  it("list: scoped by business AND course", async () => {
    reply = () => ({ data: [], error: null })
    await listStudyFiles(BIZ, COURSE)
    expectAllScoped(rec.queries, BIZ)
    expect(hasOp(rec.queries[0], "eq", "course_id", COURSE)).toBe(true)
  })

  it("list: by name, as a person counts, whatever order the uploads finished in", async () => {
    const file = (id: string, original_name: string) => ({ id, original_name })
    const names = ["Grip 10.pdf", "Grip 3.pdf", "grip 2.pdf", "Grip 1.pdf", "Breathing.pdf"]
    reply = () => ({ data: [...names.map((n, i) => file(`f${i}`, n)), file("f0b", "Grip 1.pdf")], error: null })
    expect((await listStudyFiles(BIZ, COURSE)).map((f) => `${f.original_name} ${f.id}`)).toEqual([
      "Breathing.pdf f4",
      "Grip 1.pdf f0b", // the same name twice: always in the same order
      "Grip 1.pdf f3",
      "grip 2.pdf f2",
      "Grip 3.pdf f1",
      "Grip 10.pdf f0",
    ])
  })

  it("summaries: one query, scoped by business, selecting only what a list needs", async () => {
    reply = () => ({ data: [{ id: "f1", course_id: COURSE, status: "ready" }], error: null })
    expect(await listStudyFileSummaries(BIZ)).toEqual([{ id: "f1", course_id: COURSE, status: "ready" }])
    expect(rec.queries).toHaveLength(1)
    expect(rec.queries[0].table).toBe("study_files")
    expect(hasOp(rec.queries[0], "eq", "business_id", BIZ)).toBe(true)
    // created_at: the library tells an upload that stopped (uploadStopped in lib/study/course-status.ts). kind: a Loom
    // waiting for its transcript (needsTranscript, same file). The last three: a file he has already (own-files.ts).
    expect(
      hasOp(
        rec.queries[0],
        "select",
        "id, course_id, module_id, kind, status, processed_at, created_at, original_name, size_bytes, source_url",
      ),
    ).toBe(true)
  })

  it("summaries: reads past PostgREST's 1000-row cap in pages, each page scoped", async () => {
    const page = (n: number) => Array.from({ length: n }, () => ({ course_id: COURSE, status: "ready" }))
    reply = () => ({ data: rec.queries.length === 1 ? page(1000) : page(3), error: null })
    const out = await listStudyFileSummaries(BIZ)
    expect(out).toHaveLength(1003)
    expect(rec.queries).toHaveLength(2)
    expect(hasOp(rec.queries[0], "range", 0, 999)).toBe(true)
    expect(hasOp(rec.queries[1], "range", 1000, 1999)).toBe(true)
    expectAllScoped(rec.queries, BIZ)
    expect(rec.queries.every((q) => hasOp(q, "order", "id"))).toBe(true)
  })

  it("summaries: an error is thrown, not read as no files", async () => {
    reply = () => ({ data: null, error: { code: "42P01", message: "boom" } })
    await expect(listStudyFileSummaries(BIZ)).rejects.toThrow(/listStudyFileSummaries failed/)
  })

  it("get: scoped by business AND id; null when missing", async () => {
    reply = () => ({ data: null, error: null })
    expect(await getStudyFile(BIZ, F1)).toBeNull()
    expectAllScoped(rec.queries, BIZ)
    expect(hasOp(rec.queries[0], "eq", "id", F1)).toBe(true)
  })

  it("create: course must be this business's; row starts as 'uploading'", async () => {
    reply = (q) => ({
      data: q.table === "study_courses" ? { id: COURSE } : { id: F1, status: "uploading" },
      error: null,
    })
    const out = await createStudyFile(BIZ, {
      course_id: COURSE,
      kind: "pdf",
      original_name: "a.pdf",
      mime: "application/pdf",
      size_bytes: 10,
      storage_path: `${BIZ}/${COURSE}/a.pdf`,
    })
    expect(out).toMatchObject({ id: F1 })
    expectAllScoped(rec.queries, BIZ)
    const ins = firstArg(rec.queries.find((q) => hasOp(q, "insert"))!, "insert") as Record<string, unknown>
    expect(ins).toMatchObject({ business_id: BIZ, course_id: COURSE, kind: "pdf", status: "uploading" })
  })

  it("create: a caller-chosen id and status are kept (the route puts the id in the storage path; a Loom link starts uploaded)", async () => {
    reply = (q) => ({ data: q.table === "study_courses" ? { id: COURSE } : { id: F1 }, error: null })
    await createStudyFile(BIZ, { id: F1, status: "uploaded", course_id: COURSE, kind: "loom", original_name: "x" })
    const ins = firstArg(rec.queries.find((q) => hasOp(q, "insert"))!, "insert") as Record<string, unknown>
    expect(ins).toMatchObject({ id: F1, status: "uploaded", business_id: BIZ })
  })

  it("create: a loom row carries its url", async () => {
    await createStudyFile(BIZ, {
      course_id: COURSE,
      kind: "loom",
      original_name: "Loom",
      source_url: "https://loom.com/share/x",
    })
    const ins = firstArg(rec.queries.find((q) => hasOp(q, "insert"))!, "insert") as Record<string, unknown>
    expect(ins).toMatchObject({ kind: "loom", source_url: "https://loom.com/share/x" })
  })

  it("create: refuses a course that is not this business's, and writes nothing", async () => {
    reply = () => ({ data: null, error: null })
    await expect(createStudyFile(BIZ, { course_id: FOREIGN, kind: "pdf", original_name: "a.pdf" })).rejects.toThrow(
      /not found/i,
    )
    expect(rec.queries.some((q) => hasOp(q, "insert"))).toBe(false)
  })

  it("update: scoped by business AND id, writes only the patch", async () => {
    await updateStudyFile(BIZ, F1, { status: "ready", page_count: 12, processed_at: "2026-12-15T00:00:00Z" })
    expectAllScoped(rec.queries, BIZ)
    expect(firstArg(rec.queries[0], "update")).toEqual({
      status: "ready",
      page_count: 12,
      processed_at: "2026-12-15T00:00:00Z",
    })
    expect(hasOp(rec.queries[0], "eq", "id", F1)).toBe(true)
  })

  it("delete: returns the storage_path, scoped by business AND id", async () => {
    reply = () => ({ data: { storage_path: "p/a.pdf" }, error: null })
    expect(await deleteStudyFile(BIZ, F1)).toBe("p/a.pdf")
    expectAllScoped(rec.queries, BIZ)
    expect(hasOp(rec.queries[0], "delete")).toBe(true)
    expect(hasOp(rec.queries[0], "eq", "id", F1)).toBe(true)
  })

  it("delete: null when nothing matched", async () => {
    reply = () => ({ data: null, error: null })
    expect(await deleteStudyFile(BIZ, F1)).toBeNull()
  })
})

describe("study-files DAL: module and lesson links", () => {
  const MOD = "00000000-0000-0000-0000-0000000000a1"
  const LES = "00000000-0000-0000-0000-0000000000b1"
  const inserted = () => rec.queries.some((q) => hasOp(q, "insert"))
  const wrote = () => rec.queries.some((q) => hasOp(q, "update"))
  // found: which parent tables answer; the file row (for update) is read from study_files
  const parents =
    (found: { course?: boolean; module?: boolean; lesson?: boolean }, file?: Record<string, unknown>) =>
    (q: RecordedQuery): Reply => {
      if (hasOp(q, "insert") || hasOp(q, "update")) return { data: { id: F1 }, error: null }
      if (q.table === "study_courses") return { data: found.course === false ? null : { id: COURSE }, error: null }
      if (q.table === "study_modules") return { data: found.module === false ? null : { id: MOD }, error: null }
      if (q.table === "study_lessons") return { data: found.lesson === false ? null : { id: LES }, error: null }
      return { data: file ?? null, error: null }
    }

  it("create: reads the module in THIS business and course, and the lesson in THAT module", async () => {
    reply = parents({})
    await createStudyFile(BIZ, {
      course_id: COURSE,
      kind: "pdf",
      original_name: "a.pdf",
      module_id: MOD,
      lesson_id: LES,
    })
    expectAllScoped(rec.queries, BIZ)
    const mod = rec.queries.find((q) => q.table === "study_modules")!
    expect(hasOp(mod, "eq", "id", MOD) && hasOp(mod, "eq", "course_id", COURSE)).toBe(true)
    const les = rec.queries.find((q) => q.table === "study_lessons")!
    expect(hasOp(les, "eq", "id", LES) && hasOp(les, "eq", "module_id", MOD)).toBe(true)
    expect(inserted()).toBe(true)
  })

  it("create: refuses a module from another business or course, and writes nothing", async () => {
    reply = parents({ module: false })
    await expect(
      createStudyFile(BIZ, { course_id: COURSE, kind: "pdf", original_name: "a.pdf", module_id: FOREIGN }),
    ).rejects.toThrow(/module not found/i)
    expect(inserted()).toBe(false)
  })

  it("create: refuses a lesson from another business or module, and writes nothing", async () => {
    reply = parents({ lesson: false })
    await expect(
      createStudyFile(BIZ, {
        course_id: COURSE,
        kind: "pdf",
        original_name: "a.pdf",
        module_id: MOD,
        lesson_id: FOREIGN,
      }),
    ).rejects.toThrow(/lesson not found/i)
    expect(inserted()).toBe(false)
  })

  it("create: refuses a lesson with no module", async () => {
    reply = parents({})
    await expect(
      createStudyFile(BIZ, { course_id: COURSE, kind: "pdf", original_name: "a.pdf", lesson_id: LES }),
    ).rejects.toThrow(/needs its module/i)
    expect(inserted()).toBe(false)
  })

  it("update: refuses a foreign module, and writes nothing", async () => {
    reply = parents({ module: false }, { id: F1, course_id: COURSE, module_id: null, lesson_id: null })
    await expect(updateStudyFile(BIZ, F1, { module_id: FOREIGN })).rejects.toThrow(/module not found/i)
    expect(wrote()).toBe(false)
  })

  it("update: refuses a foreign lesson, judged against the module the file already has", async () => {
    reply = parents({ lesson: false }, { id: F1, course_id: COURSE, module_id: MOD, lesson_id: null })
    await expect(updateStudyFile(BIZ, F1, { lesson_id: FOREIGN })).rejects.toThrow(/lesson not found/i)
    expect(wrote()).toBe(false)
    const les = rec.queries.find((q) => q.table === "study_lessons")!
    expect(hasOp(les, "eq", "module_id", MOD)).toBe(true)
  })

  it("update: moving the module away from a file that has a lesson is refused", async () => {
    reply = parents({}, { id: F1, course_id: COURSE, module_id: MOD, lesson_id: LES })
    await expect(updateStudyFile(BIZ, F1, { module_id: null })).rejects.toThrow(/needs its module/i)
    expect(wrote()).toBe(false)
  })

  it("update: a valid link goes through, every read scoped; a status-only patch reads no parents", async () => {
    reply = parents({}, { id: F1, course_id: COURSE, module_id: null, lesson_id: null })
    await updateStudyFile(BIZ, F1, { module_id: MOD, lesson_id: LES })
    expectAllScoped(rec.queries, BIZ)
    expect(wrote()).toBe(true)
    rec.queries.length = 0
    await updateStudyFile(BIZ, F1, { status: "ready" })
    expect(rec.queries).toHaveLength(1)
  })

  it("claim: one conditional update, scoped, only readable statuses; answers the moved ids", async () => {
    reply = () => ({ data: [{ id: F1 }], error: null })
    expect(await claimStudyFilesForProcessing(BIZ, [F1, FOREIGN])).toEqual([F1])
    expect(rec.queries).toHaveLength(1)
    expectAllScoped(rec.queries, BIZ)
    const q = rec.queries[0]
    expect(hasOp(q, "in", "id", [F1, FOREIGN])).toBe(true)
    expect(hasOp(q, "in", "status", ["uploaded", "failed", "unreadable"])).toBe(true)
    expect(firstArg(q, "update")).toMatchObject({ status: "processing", status_reason: null })
    const payload = firstArg(q, "update") as { processing_queued_at: unknown; processing_started_at: unknown }
    expect(typeof payload.processing_queued_at).toBe("string")
    // null, not now: the task stamps the start, and a reset start is what stops an older run's write.
    expect(payload.processing_started_at).toBeNull()
  })

  it("claim: the caller may widen the statuses it claims from (a new Loom transcript re-reads a ready Loom)", async () => {
    reply = () => ({ data: [{ id: F1 }], error: null })
    await claimStudyFilesForProcessing(BIZ, [F1], ["uploaded", "failed", "unreadable", "ready"])
    expect(hasOp(rec.queries[0], "in", "status", ["uploaded", "failed", "unreadable", "ready"])).toBe(true)
    expectAllScoped(rec.queries, BIZ)
  })

  it("claim: no ids makes no query", async () => {
    expect(await claimStudyFilesForProcessing(BIZ, [])).toEqual([])
    expect(rec.queries).toHaveLength(0)
  })
})
