// INTEGRATION TEST — opt-in: `npm run test:integration -- __tests__/integration/db/study-chunks-tenancy.test.ts`.
// Excluded from `npm test`.
//
// match_study_chunks (migration 00306) must never return another business's passage, even when the caller sends
// that passage's exact vector and exact words. It runs the real RPC through the real PostgREST, as the app does.
// It writes a throwaway course, file and passage for two businesses and deletes them afterwards (the passages and
// files go with their course, on delete cascade). Vectors are built here: no AI call is made.
//
// DEV CLONE ONLY: it refuses to start unless .env.local points at the clone.
import { describe, it, expect, beforeAll, afterAll } from "vitest"
import { createServiceRoleClient } from "@/lib/supabase"
import { matchStudyChunks } from "@/lib/db/study-chunks"

const CLONE_HOST = "anjvztjiokcgiyhobknq.supabase.co"
// Two existing test businesses on the clone (seeded tenants, not DJP).
const BIZ_A = "82d5b238-1653-4a04-9d2d-2f65e5a8c225"
const BIZ_B = "24516411-4cd7-46c0-a4e9-7f34c29e9112"

const host = new URL(process.env.NEXT_PUBLIC_SUPABASE_URL ?? "http://none").hostname
if (host !== CLONE_HOST) throw new Error(`DEV CLONE ONLY: refusing, NEXT_PUBLIC_SUPABASE_URL points at ${host}`)

/** A 384-dim unit vector pointing along one axis. */
const axis = (i: number) => Array.from({ length: 384 }, (_, j) => (j === i ? 1 : 0))

const supabase = createServiceRoleClient()
const courses: string[] = []
const seeded: Record<string, { chunkId: string; text: string; vector: number[] }> = {}

async function seed(businessId: string, tag: string, vector: number[], crowd: number[][] = []) {
  const text = `Tenancy probe ${tag}: eccentric hamstring loading after a grade two strain.`
  const course = await supabase
    .from("study_courses")
    .insert({ business_id: businessId, title: `P2.3 tenancy probe ${tag}` })
    .select("id")
    .single()
  if (course.error) throw new Error(course.error.message)
  courses.push(course.data.id)
  const file = await supabase
    .from("study_files")
    .insert({ business_id: businessId, course_id: course.data.id, kind: "pdf", original_name: "probe.pdf" })
    .select("id")
    .single()
  if (file.error) throw new Error(file.error.message)
  const chunk = await supabase
    .from("study_chunks")
    .insert({
      business_id: businessId,
      course_id: course.data.id,
      file_id: file.data.id,
      position: 0,
      text,
      body_areas: ["hamstring"],
      embedding: JSON.stringify(vector),
    })
    .select("id")
    .single()
  if (chunk.error) throw new Error(chunk.error.message)
  seeded[businessId] = { chunkId: chunk.data.id, text, vector }
  const others = crowd.map((v, i) => ({
    business_id: businessId,
    course_id: course.data.id,
    file_id: file.data.id,
    position: i + 1,
    text: "Crowd.",
    embedding: JSON.stringify(v),
  }))
  if (others.length) {
    const { error } = await supabase.from("study_chunks").insert(others)
    if (error) throw new Error(error.message)
  }
  return { chunkId: chunk.data.id as string, courseId: course.data.id as string }
}

beforeAll(async () => {
  await seed(BIZ_A, "alpha", axis(3))
  await seed(BIZ_B, "bravo", axis(7))
})

afterAll(async () => {
  if (courses.length) await supabase.from("study_courses").delete().in("id", courses)
  const left = await supabase.from("study_chunks").select("id").in("course_id", courses)
  expect(left.data ?? []).toHaveLength(0)
})

describe("match_study_chunks tenancy (dev clone)", () => {
  it("business A searching with B's exact vector and words gets none of B's passages", async () => {
    const b = seeded[BIZ_B]
    // Its own words too: this business has real courses by now, whose passages fill the 40 of the search by meaning.
    const query = `${b.text} or ${seeded[BIZ_A].text}`
    const rows = await matchStudyChunks(supabase, BIZ_A, { embedding: b.vector, query, limit: 80 })
    expect(rows.every((r) => r.business_id === BIZ_A)).toBe(true)
    expect(rows.map((r) => r.id)).not.toContain(b.chunkId)
    // Its own passage still comes back, so the empty-of-B result is not an empty result.
    expect(rows.map((r) => r.id)).toContain(seeded[BIZ_A].chunkId)
  })

  it("control: business B gets its own passage for the same search, first, from both arms", async () => {
    const b = seeded[BIZ_B]
    const rows = await matchStudyChunks(supabase, BIZ_B, { embedding: b.vector, query: b.text, limit: 50 })
    expect(rows[0].id).toBe(b.chunkId)
    expect(rows[0].text).toBe(b.text)
    // Ranked first in the vector arm AND the full-text arm: 1/61 + 1/61.
    expect(rows[0].score).toBeCloseTo(2 / 61, 10)
    expect(rows[0]).not.toHaveProperty("embedding")
    expect(rows[0]).not.toHaveProperty("tsv")
  })

  it("the area and course filters apply, and a blank query skips the full-text arm", async () => {
    const b = seeded[BIZ_B]
    expect(await matchStudyChunks(supabase, BIZ_B, { embedding: b.vector, query: b.text, areas: ["knee"] })).toEqual([])
    const own = courses[1]
    const inCourse = await matchStudyChunks(supabase, BIZ_B, { embedding: b.vector, query: b.text, courseIds: [own] })
    expect(inCourse.map((r) => r.id)).toEqual([b.chunkId])
    const vectorOnly = await matchStudyChunks(supabase, BIZ_B, { embedding: b.vector, query: "  ", courseIds: [own] })
    expect(vectorOnly[0].score).toBeCloseTo(1 / 61, 10)
  })

  it("says how close each passage is, also one that was found by its words only", async () => {
    // 40 nearer passages fill the search by meaning, so "charlie" can only be found by its words.
    const crowd = Array.from({ length: 40 }, () => axis(9))
    const { chunkId, courseId } = await seed(BIZ_A, "charlie", axis(7), crowd)
    const search = { embedding: axis(9), query: "charlie", courseIds: [courseId], limit: 80 }
    const rows = await matchStudyChunks(supabase, BIZ_A, search)
    expect(rows).toHaveLength(41)
    const byWords = rows.find((r) => r.id === chunkId)!
    expect(byWords.score).toBeCloseTo(1 / 61, 10)
    expect(byWords.similarity).toBeCloseTo(0, 6)
    for (const r of rows) if (r !== byWords) expect(r.similarity).toBeCloseTo(1, 6)
  })
})
