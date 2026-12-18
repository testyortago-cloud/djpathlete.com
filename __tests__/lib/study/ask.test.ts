// @vitest-environment node
// Which passages a question is answered from. What is done with them is tested through the route: ask-route.test.ts.
import { describe, it, expect, vi } from "vitest"

vi.mock("@/lib/supabase", () => ({ createServiceRoleClient: () => ({}) }))
const matchMock = vi.fn()
vi.mock("@/lib/db/study-chunks", () => ({ matchStudyChunks: (_db: unknown, ...a: unknown[]) => matchMock(...a) }))
const filesMock = vi.fn()
vi.mock("@/lib/db/study-files", () => ({ listStudyFileSummaries: (...a: unknown[]) => filesMock(...a) }))

import type { StudyChunkMatch } from "@/lib/db/study-chunks"
import { findPassages, MIN_SIMILARITY, pickPassages } from "@/lib/study/ask"

/** `n` passages of a course, the best first. Scores are by rank, as the search gives them. */
const found = (course_id: string, n: number, { score = 0.03, similarity = 0.5 } = {}) =>
  Array.from({ length: n }, (_, i) => ({
    id: `${course_id}-${i}`,
    course_id,
    file_id: `f-${course_id}`,
    score: score - i * 0.0001,
    similarity,
  })) as StudyChunkMatch[]
const ids = (passages: StudyChunkMatch[]) => passages.map((p) => p.id)

describe("pickPassages", () => {
  it("takes 16 at most: the best 2 of each course first, then the best of the rest", () => {
    const picked = ids(pickPassages([...found("small", 5, { score: 0.01 }), ...found("big", 40)]))
    expect(picked).toHaveLength(16)
    expect(picked.filter((id) => id.startsWith("small"))).toEqual(["small-0", "small-1"])
    expect(picked).toContain("big-13")
    expect(picked).not.toContain("big-14")
  })

  it("hears as many courses as it can when there are more than 8: every course's best before any second", () => {
    const courses = Array.from({ length: 12 }, (_, i) => found(`c${i}`, 3, { score: 0.03 - i * 0.002 })).flat()
    const picked = ids(pickPassages(courses))
    expect(picked).toHaveLength(16)
    for (let i = 0; i < 12; i++) expect(picked).toContain(`c${i}-0`)
    expect(picked.filter((id) => id.endsWith("-1"))).toEqual(["c0-1", "c1-1", "c2-1", "c3-1"])
  })

  it("gives a course no place of its own for passages that are too far off, but may still use them", () => {
    const far = found("far", 3, { score: 0.01, similarity: MIN_SIMILARITY - 0.01 })
    expect(ids(pickPassages([...far, ...found("near", 20)])).some((id) => id.startsWith("far"))).toBe(false)
    expect(ids(pickPassages([...far, ...found("near", 3)]))).toEqual([
      "near-0",
      "near-1",
      "near-2",
      "far-0",
      "far-1",
      "far-2",
    ])
  })

  it("takes none when even the best is too far off, and all of them right at the limit", () => {
    expect(pickPassages(found("c", 5, { similarity: MIN_SIMILARITY - 0.001 }))).toEqual([])
    expect(pickPassages(found("c", 5, { similarity: MIN_SIMILARITY }))).toHaveLength(5)
    expect(pickPassages([])).toEqual([])
  })

  it("lets the writer decide when it is not known how near they are: that is never 'not covered'", () => {
    const unknown = found("c", 2).map((p) => ({ ...p, similarity: undefined as never }))
    expect(pickPassages(unknown)).toHaveLength(2)
  })
})

describe("findPassages", () => {
  const search = (question: string) => findPassages("biz", [1], { question, body_areas: ["neck"], course_ids: ["c"] })

  it("searches for any of the question's words, with nothing in them that the search reads as a sign", async () => {
    matchMock.mockResolvedValue([])
    filesMock.mockResolvedValue([])
    await search(`Is "cold" or hot-water -safe?`)
    expect(matchMock).toHaveBeenCalledWith("biz", {
      embedding: [1],
      query: "Is or cold or hot or water or safe",
      areas: ["neck"],
      courseIds: ["c"],
      limit: 80,
    })
  })

  it("leaves out passages of a file that is not ready", async () => {
    matchMock.mockResolvedValue([...found("a", 1), ...found("b", 1), ...found("c", 1)])
    filesMock.mockResolvedValue([
      { id: "f-a", status: "ready" },
      { id: "f-b", status: "processing" },
    ])
    expect(ids(await search("neck pain"))).toEqual(["a-0"])
    expect(filesMock).toHaveBeenCalledWith("biz")
  })
})
