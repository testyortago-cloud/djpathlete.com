// @vitest-environment node
import { describe, it, expect, vi } from "vitest"
import { BIZ, client, TABLES } from "@/__tests__/helpers/study-course-tables"

vi.mock("@/lib/supabase", () => ({ createServiceRoleClient: () => client }))

import {
  COURSE_LINES,
  estimateOverview,
  groupPassages,
  loadOverviewPlan,
  MODULE_LINES,
  sourceHash,
  type OverviewContent,
} from "@/lib/study/overview-plan"
import { listStudyPassageIds } from "@/lib/db/study-chunks"
import { listStudyFiles } from "@/lib/db/study-files"
import { listStudyLessonsForCourse } from "@/lib/db/study-lessons"
import { listStudyModules } from "@/lib/db/study-modules"
import { loadPassages } from "@/functions/src/study/load-passages"
import { COURSE_SECTIONS, MODULE_SECTIONS, sourceHash as theirHash } from "@/functions/src/study/generate-overview"

describe("loadOverviewPlan", () => {
  it("agrees with the functions code on every module's hash, so Try again's cost is for what is really left", async () => {
    const theirs = new Map<string | null, string[]>()
    for (const p of await loadPassages(client as never, { businessId: BIZ, courseId: "c1" })) {
      theirs.set(p.module_id, [...(theirs.get(p.module_id) ?? []), p.id])
    }
    const { parts, unreadFiles } = await loadOverviewPlan(BIZ, "c1")
    expect(parts.map((p) => [p.module_id, p.source_hash])).toEqual([...theirs].map(([m, ids]) => [m, theirHash(ids)]))
    expect(parts.map((p) => p.module_id)).toEqual(["m-b", "m-a", null])
    // Both sides could agree on a wrong order: "Lesson 2" (f3) is read before "Lesson 10" (f2).
    expect(theirs.get("m-a")).toEqual(["f3-0", "f3-2", "f3-10", "f2-0", "f2-2", "f2-10"])
    expect(parts.map((p) => [p.words, p.longest])).toEqual([
      [36, 4],
      [24, 4],
      [12, 4],
    ])
    // f7 is being read; f8 failed, so it is not waiting and is not "not read yet".
    expect(unreadFiles).toBe(1)
  })

  it("does not count an upload that stopped as not read yet, but does count one still going", async () => {
    const base = TABLES.study_files[0]
    const hours = (h: number) => new Date(Date.now() - h * 3_600_000).toISOString()
    const added = [
      { ...base, id: "u-live", status: "uploading", created_at: hours(1) },
      { ...base, id: "u-dead", status: "uploading", created_at: hours(7) },
    ]
    TABLES.study_files.push(...added)
    try {
      expect((await loadOverviewPlan(BIZ, "c1")).unreadFiles).toBe(2)
    } finally {
      for (const row of added) TABLES.study_files.splice(TABLES.study_files.indexOf(row), 1)
    }
  })

  it("the hashes from the ids alone, as the course page works them out, are the same", async () => {
    const ids = await listStudyPassageIds(client, BIZ, "c1")
    expect(Object.keys(ids[0])).toEqual(["id", "file_id", "position"])
    const course = {
      modules: await listStudyModules(BIZ, "c1"),
      lessons: await listStudyLessonsForCourse(BIZ, "c1"),
      files: (await listStudyFiles(BIZ, "c1")).reverse(), // it puts them in order itself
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
  it("counts as many lines as the writer is asked for", () => {
    const most = (sections: { about: string }[]) =>
      sections.reduce((n, s) => n + Number(s.about.match(/Up to (\d+) lines\.$/)![1]), 0)
    expect(MODULE_LINES).toBe(most(MODULE_SECTIONS))
    expect(COURSE_LINES).toBe(most(COURSE_SECTIONS))
  })

  const parts = [
    { module_id: "m1", source_hash: "h1", words: 10_000, longest: 400 },
    { module_id: "m2", source_hash: "h2", words: 10_000, longest: 400 },
  ]
  const draft = (module_id: string, source_hash: string) =>
    ({
      modules: [{ module_id, source_hash, title: "", sections: [], dropped: 0 }],
      course: null,
      unread_files: 0,
    }) as OverviewContent

  it("allows 8,000 tokens a module and 5,000 for the course, which may read every passage again", () => {
    // 20,000 words for the modules and 20,000 for the course = 108,000 tokens; 21,000 written: 0.216 + 0.210.
    // Checking 36 + 36 + 20 = 92 lines, each with 400 words = 1,080 tokens: 92 x 0.00306 = 0.28152.
    expect(estimateOverview(parts, null)).toEqual({ usd: expect.closeTo(0.70752, 10), label: "up to about $0.71" })
  })

  it("leaves out a module the draft already has, unless its passages changed", () => {
    // 10,000 + 20,000 words = 81,000 tokens read, 13,000 written: 0.162 + 0.13, and 56 lines checked: 0.17136.
    expect(estimateOverview(parts, draft("m1", "h1")).usd).toBeCloseTo(0.46336, 10)
    expect(estimateOverview(parts, draft("m1", "old")).usd).toBeCloseTo(0.70752, 10)
  })

  it("checks a module's lines at its own longest passage, and the course's at the longest of all", () => {
    const own = [parts[0], { ...parts[1], longest: 100 }]
    // Module 2's 36 lines are 300 words = 810 tokens shorter each; the course's 20 are not.
    expect(estimateOverview(parts, null).usd - estimateOverview(own, null).usd).toBeCloseTo((36 * 810 * 2) / 1e6, 10)
  })

  it("is not under the worst there can be for one dense page: every line allowed, and the page sent with each", () => {
    // 340 words in 2,400 characters. Going by the real model, a token is 2.2 characters at the least, a line takes 210
    // tokens more to check and 16 to answer, the writer's own text is 1,500, and the two calls wrote 8,500 at most.
    const [read, checked] = [2 * (2_400 / 2.2 + 1_500), 56 * (2_400 / 2.2 + 210)]
    const worst = ((read + checked) * 2 + (8_500 + 56 * 16) * 10) / 1e6
    const page = [{ module_id: "m1", source_hash: "h1", words: 340, longest: 340 }]
    expect(estimateOverview(page, null).usd).toBeGreaterThan(worst)
  })
})
