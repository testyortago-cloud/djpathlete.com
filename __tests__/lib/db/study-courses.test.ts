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
let rec: ReturnType<typeof createStudyRecorder>
let reply: (q: RecordedQuery) => Reply

vi.mock("@/lib/supabase", () => ({ createServiceRoleClient: () => rec.client }))

import {
  listStudyCourses,
  getStudyCourse,
  createStudyCourse,
  updateStudyCourse,
  deleteStudyCourse,
} from "@/lib/db/study-courses"

const row = { id: COURSE, business_id: BIZ, title: "ACL" }
beforeEach(() => {
  reply = () => ({ data: row, error: null })
  rec = createStudyRecorder((q) => reply(q))
})

describe("study-courses DAL", () => {
  it("list: scoped, newest update first", async () => {
    reply = () => ({ data: [row], error: null })
    expect(await listStudyCourses(BIZ)).toEqual([row])
    expectAllScoped(rec.queries, BIZ)
    expect(hasOp(rec.queries[0], "order", "updated_at", { ascending: false })).toBe(true)
  })

  it("get: scoped by business AND id; null when missing", async () => {
    reply = () => ({ data: null, error: null })
    expect(await getStudyCourse(BIZ, COURSE)).toBeNull()
    expectAllScoped(rec.queries, BIZ)
    expect(hasOp(rec.queries[0], "eq", "id", COURSE)).toBe(true)
  })

  it("create: writes business_id and created_by", async () => {
    await createStudyCourse(BIZ, { title: "ACL", body_areas: ["knee"] }, "u1")
    expectAllScoped(rec.queries, BIZ)
    expect(firstArg(rec.queries[0], "insert")).toMatchObject({
      business_id: BIZ,
      title: "ACL",
      body_areas: ["knee"],
      created_by: "u1",
    })
  })

  it("update: scoped, bumps updated_at, terms_ok true stamps terms_ok_at, false clears it", async () => {
    await updateStudyCourse(BIZ, COURSE, { title: "New", terms_ok: true })
    await updateStudyCourse(BIZ, COURSE, { terms_ok: false })
    expectAllScoped(rec.queries, BIZ)
    const [a, b] = rec.queries.map((q) => firstArg(q, "update") as Record<string, unknown>)
    expect(a.title).toBe("New")
    expect(typeof a.terms_ok_at).toBe("string")
    expect(typeof a.updated_at).toBe("string")
    expect(a).not.toHaveProperty("terms_ok")
    expect(b.terms_ok_at).toBeNull()
    expect(hasOp(rec.queries[0], "eq", "id", COURSE)).toBe(true)
  })

  it("update: leaves terms_ok_at alone when terms_ok is not given", async () => {
    await updateStudyCourse(BIZ, COURSE, { title: "x" })
    expect(firstArg(rec.queries[0], "update")).not.toHaveProperty("terms_ok_at")
  })

  it("delete: scoped by business AND id", async () => {
    await deleteStudyCourse(BIZ, COURSE)
    expectAllScoped(rec.queries, BIZ)
    expect(hasOp(rec.queries[0], "delete")).toBe(true)
    expect(hasOp(rec.queries[0], "eq", "id", COURSE)).toBe(true)
  })

  it("throws a real Error carrying the PostgREST message", async () => {
    reply = () => ({ data: null, error: { code: "42P01", message: "boom" } })
    await expect(listStudyCourses(BIZ)).rejects.toThrow(/boom/)
    await expect(listStudyCourses(BIZ)).rejects.toBeInstanceOf(Error)
  })
})
