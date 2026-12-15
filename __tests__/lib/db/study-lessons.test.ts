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
const MOD = "00000000-0000-0000-0000-0000000000a1"
const MOD2 = "00000000-0000-0000-0000-0000000000a2"
const L1 = "00000000-0000-0000-0000-0000000000b1"
const L2 = "00000000-0000-0000-0000-0000000000b2"
const FOREIGN = "00000000-0000-0000-0000-0000000000ff"
let rec: ReturnType<typeof createStudyRecorder>
let reply: (q: RecordedQuery) => Reply

vi.mock("@/lib/supabase", () => ({ createServiceRoleClient: () => rec.client }))

import {
  listStudyLessons,
  listStudyLessonsForCourse,
  getStudyLesson,
  createStudyLesson,
  renameStudyLesson,
  reorderStudyLessons,
  deleteStudyLesson,
} from "@/lib/db/study-lessons"

beforeEach(() => {
  reply = () => ({ data: { id: L1 }, error: null })
  rec = createStudyRecorder((q) => reply(q))
})

describe("study-lessons DAL", () => {
  it("list: scoped by business AND module, ordered by position", async () => {
    reply = () => ({ data: [], error: null })
    await listStudyLessons(BIZ, MOD)
    expectAllScoped(rec.queries, BIZ)
    expect(hasOp(rec.queries[0], "eq", "module_id", MOD)).toBe(true)
    expect(hasOp(rec.queries[0], "order", "position", { ascending: true })).toBe(true)
  })

  it("listForCourse: finds the course's module ids first, then reads lessons in those modules, both scoped", async () => {
    reply = (q) =>
      q.table === "study_modules"
        ? { data: [{ id: MOD }, { id: MOD2 }], error: null }
        : { data: [{ id: L1 }], error: null }
    expect(await listStudyLessonsForCourse(BIZ, COURSE)).toEqual([{ id: L1 }])
    expectAllScoped(rec.queries, BIZ)
    expect(hasOp(rec.queries[0], "eq", "course_id", COURSE)).toBe(true)
    expect(hasOp(rec.queries[1], "in", "module_id", [MOD, MOD2])).toBe(true)
  })

  it("listForCourse: a course with no modules has no lessons and asks nothing more", async () => {
    reply = () => ({ data: [], error: null })
    expect(await listStudyLessonsForCourse(BIZ, COURSE)).toEqual([])
    expect(rec.queries).toHaveLength(1)
  })

  it("get: scoped by business AND id, null when absent", async () => {
    reply = () => ({ data: null, error: null })
    expect(await getStudyLesson(BIZ, L1)).toBeNull()
    expectAllScoped(rec.queries, BIZ)
    expect(hasOp(rec.queries[0], "eq", "id", L1)).toBe(true)
  })

  it("create: module must be this business's, position = max + 1", async () => {
    reply = (q) =>
      q.table === "study_modules"
        ? { data: { id: MOD }, error: null }
        : hasOp(q, "insert")
          ? { data: { id: L1 }, error: null }
          : { data: { position: 2 }, error: null }
    await createStudyLesson(BIZ, { module_id: MOD, title: "Intro" })
    expectAllScoped(rec.queries, BIZ)
    const ins = rec.queries.find((q) => hasOp(q, "insert"))!
    expect(firstArg(ins, "insert")).toMatchObject({ business_id: BIZ, module_id: MOD, title: "Intro", position: 3 })
  })

  it("create: refuses a module that is not this business's, and writes nothing", async () => {
    reply = () => ({ data: null, error: null })
    await expect(createStudyLesson(BIZ, { module_id: FOREIGN, title: "x" })).rejects.toThrow(/not found/i)
    expect(rec.queries.some((q) => hasOp(q, "insert"))).toBe(false)
  })

  it("rename: scoped by business AND id", async () => {
    await renameStudyLesson(BIZ, L1, "New")
    expectAllScoped(rec.queries, BIZ)
    expect(firstArg(rec.queries[0], "update")).toEqual({ title: "New" })
    expect(hasOp(rec.queries[0], "eq", "id", L1)).toBe(true)
  })

  it("reorder: writes 0..n-1 in order and skips ids not in this module", async () => {
    reply = (q) => (hasOp(q, "update") ? { data: null, error: null } : { data: [{ id: L1 }, { id: L2 }], error: null })
    await reorderStudyLessons(BIZ, MOD, [L2, FOREIGN, L1])
    expectAllScoped(rec.queries, BIZ)
    const writes = rec.queries.filter((q) => hasOp(q, "update"))
    expect(writes.map((q) => firstArg(q, "update"))).toEqual([{ position: 0 }, { position: 1 }])
    expect(writes.map((q) => q.ops.find(([m, a]) => m === "eq" && a[0] === "id")![1][1])).toEqual([L2, L1])
    for (const w of writes) expect(hasOp(w, "eq", "module_id", MOD)).toBe(true)
  })

  it("delete: scoped by business AND id", async () => {
    await deleteStudyLesson(BIZ, L1)
    expectAllScoped(rec.queries, BIZ)
    expect(hasOp(rec.queries[0], "delete")).toBe(true)
    expect(hasOp(rec.queries[0], "eq", "id", L1)).toBe(true)
  })
})
