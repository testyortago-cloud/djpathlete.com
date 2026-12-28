// @vitest-environment node
// What each call sends. That Postgres makes the same key of a line is tested on the dev clone:
// __tests__/integration/db/study-line-flags.test.ts.
import { createHash } from "node:crypto"
import { it, expect, vi, beforeEach } from "vitest"
import { createStudyRecorder, expectAllScoped, firstArg, hasOp, type Reply } from "../../helpers/study-recorder"

let reply: Reply
const queries: ReturnType<typeof createStudyRecorder>["queries"] = []
vi.mock("@/lib/supabase", () => ({
  createServiceRoleClient: () => {
    const rec = createStudyRecorder((q) => (queries.push(q), reply))
    return rec.client
  },
}))

import { deleteStudyLineFlag, getStudyLineFlags, saveStudyLineFlag } from "@/lib/db/study-line-flags"

const BIZ = "11111111-1111-1111-1111-111111111111"
const LINE = "Hold it for 30 s, “not” 90°."

beforeEach(() => {
  queries.length = 0
  reply = { data: null, error: null }
})

it("gives one write-up's flagged lines of its business, each with its note", async () => {
  reply = {
    data: [
      { line: LINE, note: null },
      { line: "Two.", note: "It is the left." },
    ],
    error: null,
  }
  expect(await getStudyLineFlags(BIZ, "o1")).toEqual({
    outputId: "o1",
    lines: { [LINE]: null, "Two.": "It is the left." },
  })
  expect(queries.map((q) => q.table)).toEqual(["study_line_flags"])
  expectAllScoped(queries, BIZ)
  expect(hasOp(queries[0], "eq", "output_id", "o1")).toBe(true)
})

it("asks nothing when there is no write-up yet", async () => {
  expect(await getStudyLineFlags(BIZ, undefined)).toBeNull()
  expect(queries).toEqual([])
})

it("saves a flag once a line: a second time changes its note", async () => {
  await saveStudyLineFlag(BIZ, "o1", { line: LINE, note: "Wrong side" }, "u1")
  expect(queries.map((q) => q.table)).toEqual(["study_line_flags"])
  expect(queries[0].ops).toEqual([
    [
      "upsert",
      [
        { business_id: BIZ, output_id: "o1", line: LINE, note: "Wrong side", created_by: "u1" },
        { onConflict: "output_id,line_key" },
      ],
    ],
  ])
})

it("takes a flag off one line of its business, without the line itself in the address", async () => {
  await deleteStudyLineFlag(BIZ, "o1", LINE)
  expect(queries.map((q) => q.table)).toEqual(["study_line_flags"])
  expectAllScoped(queries, BIZ)
  expect(firstArg(queries[0], "delete")).toBeUndefined()
  expect(queries[0].ops.map(([method]) => method)).toContain("delete")
  expect(hasOp(queries[0], "eq", "output_id", "o1")).toBe(true)
  expect(hasOp(queries[0], "eq", "line_key", createHash("md5").update(LINE).digest("hex"))).toBe(true)
  expect(JSON.stringify(queries[0].ops)).not.toContain("Hold it")
})

it.each([
  ["getStudyLineFlags", () => getStudyLineFlags(BIZ, "o1")],
  ["saveStudyLineFlag", () => saveStudyLineFlag(BIZ, "o1", { line: LINE, note: null }, "u1")],
  ["deleteStudyLineFlag", () => deleteStudyLineFlag(BIZ, "o1", LINE)],
])("%s throws when the database refuses", async (name, call) => {
  reply = { data: null, error: { code: "42P01", message: "no such table" } }
  await expect(call()).rejects.toThrow(`${name} failed (42P01): no such table`)
})
