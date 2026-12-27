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
const M1 = "00000000-0000-0000-0000-0000000000a1"
const M2 = "00000000-0000-0000-0000-0000000000a2"
const M3 = "00000000-0000-0000-0000-0000000000a3"
const FOREIGN = "00000000-0000-0000-0000-0000000000ff"
let rec: ReturnType<typeof createStudyRecorder>
let reply: (q: RecordedQuery) => Reply

vi.mock("@/lib/supabase", () => ({ createServiceRoleClient: () => rec.client }))

import {
  listStudyModules,
  listStudyModuleSummaries,
  getStudyModule,
  createStudyModule,
  renameStudyModule,
  reorderStudyModules,
  deleteStudyModule,
} from "@/lib/db/study-modules"

beforeEach(() => {
  reply = () => ({ data: { id: M1 }, error: null })
  rec = createStudyRecorder((q) => reply(q))
})

describe("study-modules DAL", () => {
  it("list: scoped by business AND course, ordered by position", async () => {
    reply = () => ({ data: [], error: null })
    await listStudyModules(BIZ, COURSE)
    expectAllScoped(rec.queries, BIZ)
    expect(hasOp(rec.queries[0], "eq", "course_id", COURSE)).toBe(true)
    // The id too: arrange_study_files (00313) compares this order with its own.
    expect(rec.queries[0].ops.filter(([m]) => m === "order").map(([, args]) => args[0])).toEqual(["position", "id"])
  })

  it("summaries: all the modules of the business, in the order of each course, past 1,000", async () => {
    const page = (n: number) => Array.from({ length: n }, () => ({ id: M1, course_id: COURSE, title: "Week 1" }))
    reply = () => ({ data: page(rec.queries.length === 1 ? 1000 : 2), error: null })
    expect(await listStudyModuleSummaries(BIZ)).toHaveLength(1002)
    expect(rec.queries).toHaveLength(2)
    expectAllScoped(rec.queries, BIZ)
    expect(hasOp(rec.queries[1], "range", 1000, 1999)).toBe(true)
    for (const q of rec.queries) {
      expect(hasOp(q, "select", "id, course_id, title")).toBe(true)
      expect(q.ops.filter(([m]) => m === "order").map(([, args]) => args[0])).toEqual(["course_id", "position", "id"])
    }
  })

  it("summaries: an error is thrown, not read as no modules", async () => {
    reply = () => ({ data: null, error: { code: "42P01", message: "boom" } })
    await expect(listStudyModuleSummaries(BIZ)).rejects.toThrow(/listStudyModuleSummaries failed/)
  })

  it("get: scoped by business AND id, null when absent", async () => {
    reply = () => ({ data: null, error: null })
    expect(await getStudyModule(BIZ, M1)).toBeNull()
    expectAllScoped(rec.queries, BIZ)
    expect(hasOp(rec.queries[0], "eq", "id", M1)).toBe(true)
  })

  it("create: course must be this business's, position = max + 1", async () => {
    reply = (q) =>
      q.table === "study_courses"
        ? { data: { id: COURSE }, error: null }
        : hasOp(q, "insert")
          ? { data: { id: M1 }, error: null }
          : { data: { position: 4 }, error: null }
    await createStudyModule(BIZ, { course_id: COURSE, title: "Week 1" })
    expectAllScoped(rec.queries, BIZ)
    const ins = rec.queries.find((q) => hasOp(q, "insert"))!
    expect(firstArg(ins, "insert")).toMatchObject({ business_id: BIZ, course_id: COURSE, title: "Week 1", position: 5 })
  })

  it("create: first module gets position 0", async () => {
    reply = (q) =>
      q.table === "study_courses" || hasOp(q, "insert")
        ? { data: { id: COURSE }, error: null }
        : { data: null, error: null }
    await createStudyModule(BIZ, { course_id: COURSE, title: "Week 1" })
    expect(firstArg(rec.queries.find((q) => hasOp(q, "insert"))!, "insert")).toMatchObject({ position: 0 })
  })

  it("create: refuses a course that is not this business's, and writes nothing", async () => {
    reply = () => ({ data: null, error: null })
    await expect(createStudyModule(BIZ, { course_id: FOREIGN, title: "x" })).rejects.toThrow(/not found/i)
    expect(rec.queries.some((q) => hasOp(q, "insert"))).toBe(false)
  })

  it("rename: scoped by business AND id", async () => {
    await renameStudyModule(BIZ, M1, "New")
    expectAllScoped(rec.queries, BIZ)
    expect(firstArg(rec.queries[0], "update")).toEqual({ title: "New" })
    expect(hasOp(rec.queries[0], "eq", "id", M1)).toBe(true)
  })

  it("reorder: writes 0..n-1 in the given order and skips ids that are not in this course", async () => {
    reply = (q) =>
      hasOp(q, "update") ? { data: null, error: null } : { data: [{ id: M1 }, { id: M2 }, { id: M3 }], error: null }
    await reorderStudyModules(BIZ, COURSE, [M3, FOREIGN, M1, M2])
    expectAllScoped(rec.queries, BIZ)
    const writes = rec.queries.filter((q) => hasOp(q, "update"))
    expect(writes.map((q) => firstArg(q, "update"))).toEqual([{ position: 0 }, { position: 1 }, { position: 2 }])
    expect(writes.map((q) => q.ops.find(([m, a]) => m === "eq" && a[0] === "id")![1][1])).toEqual([M3, M1, M2])
    for (const w of writes) expect(hasOp(w, "eq", "course_id", COURSE)).toBe(true)
  })

  it("delete: scoped by business AND id", async () => {
    await deleteStudyModule(BIZ, M1)
    expectAllScoped(rec.queries, BIZ)
    expect(hasOp(rec.queries[0], "delete")).toBe(true)
    expect(hasOp(rec.queries[0], "eq", "id", M1)).toBe(true)
  })

  it("throws a real Error on a database error", async () => {
    reply = () => ({ data: null, error: { code: "x", message: "boom" } })
    await expect(listStudyModules(BIZ, COURSE)).rejects.toThrow(/boom/)
  })
})
