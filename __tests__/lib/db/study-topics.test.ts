// @vitest-environment node
import { inspect } from "node:util"
import { describe, it, expect, vi, beforeEach } from "vitest"
import {
  createStudyRecorder,
  expectAllScoped,
  firstArg,
  hasOp,
  type RecordedQuery,
  type Reply,
} from "../../helpers/study-recorder"

let respond: (q: RecordedQuery) => Reply = () => ({ data: [], error: null })
let rec = createStudyRecorder((q) => respond(q))
vi.mock("@/lib/supabase", () => ({ createServiceRoleClient: () => rec.client }))

import {
  addStudyTopic,
  keepStudyTopic,
  listStudyTopics,
  removeStudyTopic,
  saveSuggestedTopics,
} from "@/lib/db/study-topics"

const BIZ = "11111111-1111-1111-1111-111111111111"
const ID = "00000000-0000-0000-0000-0000000000a1"
const USER = "00000000-0000-0000-0000-000000000001"
const TAKEN = { code: "23505", message: "duplicate key" }
const row = (over: object) => ({
  id: ID,
  title: "Hamstring strain",
  body_area: "hamstring",
  status: "kept",
  course_ids: [],
  ...over,
})
const did = (method: string) => rec.queries.filter((q) => q.ops.some(([m]) => m === method))

beforeEach(() => {
  respond = () => ({ data: [], error: null })
  rec = createStudyRecorder((q) => respond(q))
})

it("lists every topic of the business, past 1,000", async () => {
  respond = (q) => ({ data: Array(hasOp(q, "range", 0, 999) ? 1000 : 4).fill(row({})), error: null })
  expect(await listStudyTopics(BIZ)).toHaveLength(1004)
  expectAllScoped(rec.queries, BIZ)
})

describe("saveSuggestedTopics", () => {
  const topics = ["A", "B", "C"].map((title) => ({ title, body_area: null, course_ids: ["c1"] }))

  it("saves each as a suggestion, and skips one that someone else has just added", async () => {
    respond = (q) => ({ data: null, error: (firstArg(q, "insert") as { title: string }).title === "B" ? TAKEN : null })
    expect(await saveSuggestedTopics(BIZ, topics, USER)).toEqual({ saved: 2, failed: 0 })
    expectAllScoped(rec.queries, BIZ)
    expect(firstArg(rec.queries[0], "insert")).toEqual({
      ...topics[0],
      business_id: BIZ,
      status: "suggested",
      created_by: USER,
    })
  })

  it("counts the ones that failed apart from the ones that were saved, and logs no title", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {})
    const named = ["Jumper's knee", "Groin strain", "ACL tear"].map((title) => ({ ...topics[0], title }))
    respond = (q) => {
      const { title } = firstArg(q, "insert") as { title: string }
      // Postgres repeats the whole row in `details`.
      if (title === "Jumper's knee")
        return { data: null, error: { code: "23514", message: "refused", details: `Failing row contains (${title})` } }
      if (title === "Groin strain") throw new Error("fetch failed")
      return { data: null, error: null }
    }
    expect(await saveSuggestedTopics(BIZ, named, USER)).toEqual({ saved: 1, failed: 2 })
    expect(log).toHaveBeenCalledTimes(1)
    // Not JSON, which shows nothing of an Error.
    const logged = inspect(log.mock.calls, { depth: null })
    expect(logged).toContain("2 suggested topics not saved")
    expect(logged).toContain("refused")
    expect(logged).not.toMatch(/jumper|groin|acl/i)
  })

  it("sends at most 10 at once", async () => {
    let going = 0
    let most = 0
    respond = () => {
      most = Math.max(most, ++going)
      queueMicrotask(() => queueMicrotask(() => queueMicrotask(() => going--)))
      return { data: null, error: null }
    }
    const lots = Array.from({ length: 25 }, (_, i) => ({ ...topics[0], title: `T ${i}` }))
    expect(await saveSuggestedTopics(BIZ, lots, USER)).toEqual({ saved: 25, failed: 0 })
    expect(most).toBe(10)
  })
})

describe("addStudyTopic", () => {
  const input = { title: "HAMSTRING strain", body_area: null }

  it("adds a typed topic as kept, with no courses", async () => {
    respond = () => ({ data: row({}), error: null })
    expect(await addStudyTopic(BIZ, input, USER)).toMatchObject({ result: "added", topic: { id: ID } })
    expect(firstArg(rec.queries[0], "insert")).toEqual({ ...input, business_id: BIZ, status: "kept", created_by: USER })
  })

  it.each(["kept", "suggested"])("says one that is already %s is there, and changes nothing", async (status) => {
    respond = (q) =>
      firstArg(q, "insert")
        ? { data: null, error: TAKEN }
        : { data: [row({ status }), row({ id: "x", title: "Other" })], error: null }
    expect(await addStudyTopic(BIZ, input, USER)).toMatchObject({ result: "exists", topic: { id: ID, status } })
    expect(did("update")).toHaveLength(0)
    expectAllScoped(rec.queries, BIZ)
  })

  it.each([
    [null, { status: "kept" }],
    ["hip" as const, { status: "kept", body_area: "hip" }],
  ])("brings a removed one back as kept; an area typed as %s", async (body_area, patch) => {
    respond = (q) =>
      firstArg(q, "insert")
        ? { data: null, error: TAKEN }
        : firstArg(q, "update")
          ? { data: row({}), error: null }
          : { data: [row({ status: "dismissed" })], error: null }
    expect(await addStudyTopic(BIZ, { ...input, body_area }, USER)).toMatchObject({ result: "restored" })
    const [update] = did("update")
    expect(firstArg(update, "update")).toEqual(patch)
    expect(hasOp(update, "eq", "id", ID)).toBe(true)
    expectAllScoped(rec.queries, BIZ)
  })
})

describe("keep and remove", () => {
  it("keeps one, and answers null for one that is not in this business", async () => {
    respond = () => ({ data: row({}), error: null })
    expect(await keepStudyTopic(BIZ, ID)).toMatchObject({ id: ID })
    expect(firstArg(rec.queries[0], "update")).toEqual({ status: "kept" })
    expect(hasOp(rec.queries[0], "eq", "id", ID)).toBe(true)
    expect(hasOp(rec.queries[0], "eq", "status", "suggested")).toBe(true)
    respond = () => ({ data: null, error: null })
    expect(await keepStudyTopic(BIZ, ID)).toBeNull()
    expectAllScoped(rec.queries, BIZ)
  })

  it.each([
    ["kept", true],
    ["dismissed", false],
  ])("changes nothing about one that is %s by now", async (status, answered) => {
    respond = (q) => ({ data: firstArg(q, "update") ? null : row({ status }), error: null })
    const topic = await keepStudyTopic(BIZ, ID)
    expect(topic?.status).toBe(answered ? status : undefined)
    expect(did("update").every((q) => hasOp(q, "eq", "status", "suggested"))).toBe(true)
    expectAllScoped(rec.queries, BIZ)
  })

  it.each(["suggested", "kept"])("marks a %s suggestion removed, and never deletes it", async (status) => {
    respond = () => ({ data: row({ status, course_ids: ["gone"] }), error: null })
    expect(await removeStudyTopic(BIZ, ID)).toMatchObject({ id: ID })
    expect(firstArg(did("update")[0], "update")).toEqual({ status: "dismissed" })
    // Only the gap its page left goes: the page it leads to is a 404 from now on.
    expect(did("delete").map((q) => q.table)).toEqual(["study_questions"])
    expect(hasOp(did("delete")[0], "eq", "topic_id", ID)).toBe(true)
    expectAllScoped(rec.queries, BIZ)
  })

  it("deletes a typed topic, and the database its gap with it", async () => {
    respond = () => ({ data: row({}), error: null })
    await removeStudyTopic(BIZ, ID)
    expect(did("delete").map((q) => q.table)).toEqual(["study_topics"])
    expect(hasOp(did("delete")[0], "eq", "id", ID)).toBe(true)
    expect(did("update")).toHaveLength(0)
    expectAllScoped(rec.queries, BIZ)
  })

  it("answers null for one that is not in this business, and changes nothing", async () => {
    respond = () => ({ data: null, error: null })
    expect(await removeStudyTopic(BIZ, ID)).toBeNull()
    expect([...did("update"), ...did("delete")]).toHaveLength(0)
    expectAllScoped(rec.queries, BIZ)
  })
})
