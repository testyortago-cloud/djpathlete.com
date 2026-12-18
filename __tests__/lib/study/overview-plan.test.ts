// @vitest-environment node
import { describe, it, expect, vi } from "vitest"
import type { SupabaseClient } from "@supabase/supabase-js"

type Row = Record<string, unknown>
const BIZ = "biz-1"
const own = { business_id: BIZ, course_id: "c1" }
const file = (id: string, created_at: string, module_id: string | null, lesson_id: string | null = null) => ({
  ...own,
  id,
  original_name: id,
  module_id,
  lesson_id,
  created_at,
  status: "ready",
})
// Everything that decides the order is out of step with the ids: modules, lessons, upload times, a tie, positions.
const TABLES: Record<string, Row[]> = {
  study_modules: [
    { ...own, id: "m-a", title: "A", position: 1 },
    { ...own, id: "m-b", title: "B", position: 0 },
    { ...own, id: "m-empty", title: "Empty", position: 2 },
  ],
  study_lessons: [
    { business_id: BIZ, id: "l-a", module_id: "m-b", position: 1 },
    { business_id: BIZ, id: "l-b", module_id: "m-b", position: 0 },
  ],
  study_files: [
    file("f1", "2026-01-01", null),
    file("f3", "2026-01-06", "m-a"),
    file("f2", "2026-01-06", "m-a"),
    file("f4", "2026-01-02", "m-b"),
    file("f5", "2026-01-03", "m-b", "l-a"),
    file("f6", "2026-01-04", "m-b", "l-b"),
    { ...file("f7", "2026-01-04", "m-a"), status: "processing" },
    { ...file("f8", "2026-01-04", "m-empty"), status: "failed" },
  ],
  study_chunks: [
    ...["f1", "f2", "f3", "f4", "f5", "f6", "f7"].flatMap((f) =>
      [10, 2, 0].map((position) => ({
        ...own,
        id: `${f}-${position}`,
        file_id: f,
        position,
        text: " Four words\nin  each. ",
        page_number: 1,
        start_seconds: null,
      })),
    ),
    { business_id: "biz-2", course_id: "c1", id: "theirs", file_id: "f1", position: 5, text: "Another business's." },
  ],
}
const client = {
  from(table: string) {
    const tests: ((r: Row) => boolean)[] = []
    const orders: string[] = []
    let range = [0, 999]
    let columns = "*"
    const asked = (r: Row) =>
      columns === "*" ? r : Object.fromEntries(columns.split(", ").map((c) => [c, r[c]] as const))
    const b = {
      select: (c: string) => ((columns = c), b),
      eq: (c: string, v: unknown) => (tests.push((r) => r[c] === v), b),
      in: (c: string, v: unknown[]) => (tests.push((r) => v.includes(r[c])), b),
      order: (c: string) => (orders.push(c), b),
      range: (from: number, to: number) => ((range = [from, to]), b),
      then: (res: (v: unknown) => unknown) => {
        const hit = TABLES[table].filter((r) => tests.every((t) => t(r)))
        hit.sort((x, y) => {
          for (const o of orders) if (x[o] !== y[o]) return (x[o] as string) < (y[o] as string) ? -1 : 1
          return 0
        })
        return Promise.resolve({ data: hit.slice(range[0], range[1] + 1).map(asked), error: null }).then(res)
      },
    }
    return b
  },
} as unknown as SupabaseClient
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
    // Writing: 0.108 + 0.210. Checking: (108,000 + 21,000) x $0.10/M + 5,250 x $0.50/M = 0.0129 + 0.002625.
    expect(estimateOverview(parts, null)).toEqual({ usd: expect.closeTo(0.333525, 10), label: "about $0.34" })
  })

  it("leaves out a module the draft already has, unless its passages changed", () => {
    // 10,000 + 20,000 words = 40,500 tokens read, 13,000 written: 0.081 + 0.13 + 0.0094 + 0.001625.
    expect(estimateOverview(parts, draft("m1", "h1")).usd).toBeCloseTo(0.222025, 10)
    expect(estimateOverview(parts, draft("m1", "old")).usd).toBeCloseTo(0.333525, 10)
  })
})
