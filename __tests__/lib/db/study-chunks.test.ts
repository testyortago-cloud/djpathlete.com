// @vitest-environment node
import { describe, it, expect, vi } from "vitest"
import type { SupabaseClient } from "@supabase/supabase-js"
import { createStudyRecorder, expectAllScoped, hasOp } from "../../helpers/study-recorder"
import {
  clearStudyChunksForFile,
  countStudyChunksByFile,
  listStudyFirstPassages,
  listStudyPassageAreas,
  listStudyTopicPassages,
  matchStudyChunks,
} from "@/lib/db/study-chunks"

const BIZ = "11111111-1111-1111-1111-111111111111"
const COURSE = "00000000-0000-0000-0000-0000000000c1"

describe("matchStudyChunks", () => {
  it("calls the RPC with the business, the vector as text, and null for absent filters", async () => {
    const rpc = vi.fn(async () => ({ data: [{ id: "x", score: 0.03 }], error: null }))
    const out = await matchStudyChunks({ rpc } as unknown as SupabaseClient, BIZ, {
      embedding: [0.1, 0.2],
      query: "knee pain",
      areas: [],
    })
    expect(out).toEqual([{ id: "x", score: 0.03 }])
    expect(rpc).toHaveBeenCalledWith("match_study_chunks", {
      p_business_id: BIZ,
      p_embedding: "[0.1,0.2]",
      p_query: "knee pain",
      p_areas: null,
      p_course_ids: null,
      p_limit: 20,
    })
  })

  it("passes areas, courses and limit through, and throws on an error", async () => {
    const rpc = vi.fn(async (_fn: string, _args: Record<string, unknown>) => ({
      data: null,
      error: { message: "nope" },
    }))
    await expect(
      matchStudyChunks({ rpc } as unknown as SupabaseClient, BIZ, {
        embedding: [1],
        query: "",
        areas: ["knee"],
        courseIds: [COURSE],
        limit: 5,
      }),
    ).rejects.toThrow(/nope/)
    expect(rpc.mock.calls[0][1]).toMatchObject({ p_areas: ["knee"], p_course_ids: [COURSE], p_limit: 5 })
  })
})

describe("clearStudyChunksForFile", () => {
  const FILE = "00000000-0000-0000-0000-0000000000f1"

  it("deletes one file's passages, scoped by business and file", async () => {
    const rec = createStudyRecorder(() => ({ data: null, error: null }))
    await clearStudyChunksForFile(rec.client as unknown as SupabaseClient, BIZ, FILE)
    expect(rec.queries).toHaveLength(1)
    expectAllScoped(rec.queries, BIZ)
    expect(hasOp(rec.queries[0], "delete")).toBe(true)
    expect(hasOp(rec.queries[0], "eq", "file_id", FILE)).toBe(true)
  })

  it("throws on an error", async () => {
    const rec = createStudyRecorder(() => ({ data: null, error: { message: "nope" } }))
    await expect(clearStudyChunksForFile(rec.client as unknown as SupabaseClient, BIZ, FILE)).rejects.toThrow(/nope/)
  })
})

describe("countStudyChunksByFile", () => {
  it("is scoped to business and course, and counts across pages of 1000 rows", async () => {
    let call = 0
    const rec = createStudyRecorder(() => {
      call++
      const n = call === 1 ? 1000 : 3
      return { data: Array.from({ length: n }, (_, i) => ({ file_id: i % 2 ? "b" : "a" })), error: null }
    })
    const out = await countStudyChunksByFile(rec.client as unknown as SupabaseClient, BIZ, COURSE)
    expect(out).toEqual({ a: 502, b: 501 })
    expect(rec.queries).toHaveLength(2)
    expectAllScoped(rec.queries, BIZ)
    for (const q of rec.queries) expect(hasOp(q, "eq", "course_id", COURSE)).toBe(true)
    expect(hasOp(rec.queries[1], "range", 1000, 1999)).toBe(true)
  })
})

it("reads only the first passage of each file of a course, past 1,000 files", async () => {
  const rec = createStudyRecorder((q) => ({
    data: Array(hasOp(q, "range", 0, 999) ? 1000 : 2).fill({}),
    error: null,
  }))
  expect(await listStudyFirstPassages(rec.client as unknown as SupabaseClient, BIZ, COURSE)).toHaveLength(1002)
  expectAllScoped(rec.queries, BIZ)
  for (const q of rec.queries) {
    expect(hasOp(q, "eq", "course_id", COURSE)).toBe(true)
    expect(hasOp(q, "eq", "position", 0)).toBe(true)
  }
})

describe("the passages topics are suggested from", () => {
  it("reads every passage of the business, past 1,000", async () => {
    const rec = createStudyRecorder((q) => ({
      data: Array(hasOp(q, "range", 0, 999) ? 1000 : 7).fill({}),
      error: null,
    }))
    expect(await listStudyTopicPassages(rec.client as unknown as SupabaseClient, BIZ)).toHaveLength(1007)
    expectAllScoped(rec.queries, BIZ)
  })

  it("and without their words, to tell whether a page is out of date", async () => {
    const rec = createStudyRecorder((q) => ({
      data: Array(hasOp(q, "range", 0, 999) ? 1000 : 2).fill({}),
      error: null,
    }))
    expect(await listStudyPassageAreas(rec.client as unknown as SupabaseClient, BIZ)).toHaveLength(1002)
    expect(hasOp(rec.queries[0], "select", "id, file_id, body_areas")).toBe(true)
    expectAllScoped(rec.queries, BIZ)
    for (const q of rec.queries) expect(JSON.stringify(q.ops)).not.toContain("course_id")
  })

  it("or of one course only, on every page", async () => {
    const rec = createStudyRecorder((q) => ({
      data: Array(hasOp(q, "range", 0, 999) ? 1000 : 2).fill({}),
      error: null,
    }))
    expect(await listStudyPassageAreas(rec.client as unknown as SupabaseClient, BIZ, COURSE)).toHaveLength(1002)
    expect(rec.queries).toHaveLength(2)
    expectAllScoped(rec.queries, BIZ)
    for (const q of rec.queries) expect(hasOp(q, "match", { course_id: COURSE })).toBe(true)
  })
})
