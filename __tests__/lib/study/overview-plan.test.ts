// @vitest-environment node
import { describe, it, expect, vi } from "vitest"
import { BIZ, client } from "@/__tests__/helpers/study-course-tables"

vi.mock("@/lib/supabase", () => ({ createServiceRoleClient: () => client }))

import {
  estimateOverview,
  groupPassages,
  loadOverviewPlan,
  sourceHash,
  type OverviewContent,
} from "@/lib/study/overview-plan"
import { listStudyPassageIds } from "@/lib/db/study-chunks"
import { listStudyFiles } from "@/lib/db/study-files"
import { listStudyLessonsForCourse } from "@/lib/db/study-lessons"
import { listStudyModules } from "@/lib/db/study-modules"
import { loadPassages } from "@/functions/src/study/load-passages"
import { sourceHash as theirHash } from "@/functions/src/study/generate-overview"

describe("loadOverviewPlan", () => {
  it("agrees with the functions code on every module's hash, so Try again's cost is for what is really left", async () => {
    const theirs = new Map<string | null, string[]>()
    for (const p of await loadPassages(client as never, { businessId: BIZ, courseId: "c1" })) {
      theirs.set(p.module_id, [...(theirs.get(p.module_id) ?? []), p.id])
    }
    const { parts, unreadFiles } = await loadOverviewPlan(BIZ, "c1")
    expect(parts.map((p) => [p.module_id, p.source_hash])).toEqual([...theirs].map(([m, ids]) => [m, theirHash(ids)]))
    expect(parts.map((p) => p.module_id)).toEqual(["m-b", "m-a", null])
    expect(parts.map((p) => p.words)).toEqual([36, 24, 12])
    expect(unreadFiles).toBe(2)
  })

  it("the hashes from the ids alone, as the course page works them out, are the same", async () => {
    const ids = await listStudyPassageIds(client, BIZ, "c1")
    expect(Object.keys(ids[0])).toEqual(["id", "file_id", "position"])
    const course = {
      modules: await listStudyModules(BIZ, "c1"),
      lessons: await listStudyLessonsForCourse(BIZ, "c1"),
      files: await listStudyFiles(BIZ, "c1"),
    }
    const hashes = (parts: { module_id: string | null; source_hash: string }[]) =>
      parts.map((p) => [p.module_id, p.source_hash])
    expect(hashes(groupPassages(course, ids))).toEqual(hashes((await loadOverviewPlan(BIZ, "c1")).parts))
  })

  it("a hash changes with the order of the passages", () => {
    expect(sourceHash(["a", "b"])).not.toBe(sourceHash(["b", "a"]))
  })
})

describe("estimateOverview", () => {
  const parts = [
    { module_id: "m1", source_hash: "h1", words: 10_000 },
    { module_id: "m2", source_hash: "h2", words: 10_000 },
  ]
  const draft = (module_id: string, source_hash: string) =>
    ({
      modules: [{ module_id, source_hash, title: "", sections: [], dropped: 0 }],
      course: null,
      unread_files: 0,
    }) as OverviewContent

  it("allows 8,000 tokens a module and 5,000 for the course, which may read every passage again", () => {
    // 20,000 words for the modules and 20,000 for the course = 54,000 tokens; 21,000 written.
    // Writing: 0.108 + 0.210. Checking 36 + 36 + 20 = 92 lines: 92 x (1,250 x $2/M + 40 x $10/M) = 0.2668.
    expect(estimateOverview(parts, null)).toEqual({ usd: expect.closeTo(0.5848, 10), label: "about $0.59" })
  })

  it("leaves out a module the draft already has, unless its passages changed", () => {
    // 10,000 + 20,000 words = 40,500 tokens read, 13,000 written: 0.081 + 0.13, and 56 lines checked: 0.1624.
    expect(estimateOverview(parts, draft("m1", "h1")).usd).toBeCloseTo(0.3734, 10)
    expect(estimateOverview(parts, draft("m1", "old")).usd).toBeCloseTo(0.5848, 10)
  })
})
