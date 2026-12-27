// @vitest-environment node
import { it, expect, vi, beforeEach } from "vitest"
import { createStudyRecorder, expectAllScoped, type RecordedQuery, type Reply } from "../../helpers/study-recorder"

let respond: (q: RecordedQuery) => Reply
let rec = createStudyRecorder((q) => respond(q))
const rpc = vi.fn()
vi.mock("@/lib/supabase", () => ({ createServiceRoleClient: () => ({ ...rec.client, rpc }) }))

import { arrangeStudyCourses, arrangeStudyFiles, listStudyFolders } from "@/lib/db/study-folders"

const BIZ = "11111111-1111-1111-1111-111111111111"
const COURSE = "00000000-0000-0000-0000-0000000000c1"
const BROKEN = { code: "08006", message: "no connection" }
const ARRANGEMENT = { groups: [{ id: "f1", title: "Knee", items: ["a"] }], rest: ["b"] }

beforeEach(() => {
  rpc.mockReset().mockResolvedValue({ data: null, error: null })
  rec = createStudyRecorder((q) => respond(q))
})

it("lists this business's folders by name, as a person counts, whatever their capitals", async () => {
  const titles = ["Week 10", "knee", "Week 2", "Ankle"]
  respond = () => ({ data: titles.map((title) => ({ id: title, title })), error: null })
  expect((await listStudyFolders(BIZ)).map((f) => f.title)).toEqual(["Ankle", "knee", "Week 2", "Week 10"])
  expectAllScoped(rec.queries, BIZ)
})

it("never passes a failed read off as no folders", async () => {
  respond = () => ({ data: null, error: BROKEN })
  await expect(listStudyFolders(BIZ)).rejects.toThrow("listStudyFolders failed (08006)")
})

it("saves the courses in their folders in one step, for this business", async () => {
  await arrangeStudyCourses(BIZ, ARRANGEMENT)
  expect(rpc.mock.calls).toEqual([
    ["arrange_study_courses", { p_business_id: BIZ, p_folders: ARRANGEMENT.groups, p_rest: ["b"] }],
  ])
})

it("saves the files in their modules in one step, for this course of this business", async () => {
  await arrangeStudyFiles(BIZ, COURSE, ARRANGEMENT)
  expect(rpc.mock.calls).toEqual([
    ["arrange_study_files", { p_business_id: BIZ, p_course_id: COURSE, p_modules: ARRANGEMENT.groups, p_rest: ["b"] }],
  ])
})

it("says when it was not saved", async () => {
  rpc.mockResolvedValue({ data: null, error: BROKEN })
  await expect(arrangeStudyCourses(BIZ, ARRANGEMENT)).rejects.toThrow("arrangeStudyCourses failed (08006)")
  await expect(arrangeStudyFiles(BIZ, COURSE, ARRANGEMENT)).rejects.toThrow("arrangeStudyFiles failed (08006)")
})
