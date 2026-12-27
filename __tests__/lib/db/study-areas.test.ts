// @vitest-environment node
import { it, expect, vi, beforeEach } from "vitest"
import {
  createStudyRecorder,
  expectAllScoped,
  hasOp,
  type RecordedQuery,
  type Reply,
} from "../../helpers/study-recorder"

let respond: (q: RecordedQuery) => Reply
let rec = createStudyRecorder((q) => respond(q))
const rpc = vi.fn()
vi.mock("@/lib/supabase", () => ({ createServiceRoleClient: () => ({ ...rec.client, rpc }) }))

import { addStudyArea, deleteStudyArea, listStudyAreas } from "@/lib/db/study-areas"
import { STUDY_BODY_AREAS } from "@/lib/study/body-areas"

const BIZ = "11111111-1111-1111-1111-111111111111"
const USER = "00000000-0000-0000-0000-000000000001"
const CALF = { code: "own-0a1b2c3d", label: "Calf and shin" } as const
const BROKEN = { code: "08006", message: "no connection" }

beforeEach(() => {
  rpc.mockReset()
  respond = () => ({ data: [CALF], error: null })
  rec = createStudyRecorder((q) => respond(q))
})

it("lists the eight, then this business's own by name", async () => {
  expect(await listStudyAreas(BIZ)).toEqual([...STUDY_BODY_AREAS, CALF])
  expectAllScoped(rec.queries, BIZ)
  expect(hasOp(rec.queries[0], "order", "label")).toBe(true)
})

it("never passes a failed read off as no areas of his own", async () => {
  respond = () => ({ data: null, error: BROKEN })
  await expect(listStudyAreas(BIZ)).rejects.toThrow("listStudyAreas failed (08006)")
})

it("adds one with its passages in one step, and answers the code the database gave it", async () => {
  rpc.mockResolvedValue({ data: CALF.code, error: null })
  expect(await addStudyArea(BIZ, CALF.label, USER, ["p1"])).toEqual(CALF)
  expect(rpc).toHaveBeenCalledWith("add_study_area", {
    p_business_id: BIZ,
    p_label: CALF.label,
    p_created_by: USER,
    p_chunk_ids: ["p1"],
  })
})

it("answers null for a name that is taken, and throws for anything else", async () => {
  rpc.mockResolvedValue({ data: null, error: { code: "23505", message: "duplicate key" } })
  expect(await addStudyArea(BIZ, CALF.label, USER, [])).toBeNull()
  rpc.mockResolvedValue({ data: null, error: BROKEN })
  await expect(addStudyArea(BIZ, CALF.label, USER, [])).rejects.toThrow("addStudyArea failed (08006)")
})

it("deletes one, and says when there was none", async () => {
  rpc.mockResolvedValue({ data: true, error: null })
  expect(await deleteStudyArea(BIZ, CALF.code)).toBe(true)
  expect(rpc).toHaveBeenCalledWith("delete_study_area", { p_business_id: BIZ, p_code: CALF.code })
  rpc.mockResolvedValue({ data: false, error: null })
  expect(await deleteStudyArea(BIZ, CALF.code)).toBe(false)
  rpc.mockResolvedValue({ data: null, error: BROKEN })
  await expect(deleteStudyArea(BIZ, CALF.code)).rejects.toThrow("deleteStudyArea failed (08006)")
})
