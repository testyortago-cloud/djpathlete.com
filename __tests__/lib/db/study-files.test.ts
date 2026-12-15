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

import { listStudyFiles, getStudyFile, createStudyFile, updateStudyFile, deleteStudyFile } from "@/lib/db/study-files"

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
