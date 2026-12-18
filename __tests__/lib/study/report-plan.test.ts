// @vitest-environment node
import { afterAll, beforeAll, describe, it, expect, vi } from "vitest"
import { BIZ, client, TABLES } from "@/__tests__/helpers/study-course-tables"

vi.mock("@/lib/supabase", () => ({ createServiceRoleClient: () => client }))

import {
  estimateReport,
  loadReportPlan,
  loadWriteUpPlan,
  teachingLines,
  type ReportContent,
} from "@/lib/study/report-plan"
import { loadOverviewPlan } from "@/lib/study/overview-plan"
import { groupChapters, teachingLines as theirLines } from "@/functions/src/study/generate-report"
import { loadPassages, type LoadedPassage } from "@/functions/src/study/load-passages"

describe("loadReportPlan", () => {
  const kinds = new Map(TABLES.study_files.map((f) => [f, f.kind]))
  const setKind = (pictures: string[]) => {
    for (const f of TABLES.study_files) f.kind = pictures.includes(f.id as string) ? "image" : "pdf"
  }
  // In reading order: m-b has f6 (a lesson), f5 (another lesson), f4 (no lesson); m-a has f2, f3; then f1 in no module.
  beforeAll(() => setKind(["f6", "f5", "f4", "f2", "f3", "f1"]))
  afterAll(() => kinds.forEach((kind, f) => (f.kind = kind)))

  async function theirs() {
    const modules = new Map<string | null, LoadedPassage[]>()
    for (const p of await loadPassages(client as never, { businessId: BIZ, courseId: "c1" })) {
      modules.set(p.module_id, [...(modules.get(p.module_id) ?? []), p])
    }
    return [...modules.values()]
      .flatMap(groupChapters)
      .map(({ file_ids, source_hash, words }) => ({ file_ids, source_hash, words }))
  }

  it("has exactly the chapters the writer makes, so the cost is for what is really written", async () => {
    const { parts, unreadFiles } = await loadReportPlan(BIZ, "c1")
    expect(parts).toEqual(await theirs())
    expect(parts.map((p) => p.file_ids)).toEqual([["f6"], ["f5"], ["f4"], ["f2", "f3"], ["f1"]])
    expect(parts.map((p) => p.words)).toEqual([12, 12, 12, 24, 12])
    expect(unreadFiles).toBe(2)
  })

  it("also when the pictures have another file between them", async () => {
    setKind(["f2"])
    const { parts } = await loadReportPlan(BIZ, "c1")
    expect(parts).toEqual(await theirs())
    expect(parts).toHaveLength(6)
  })
})

describe("estimateReport", () => {
  const parts = [
    { file_ids: ["f1"], source_hash: "h1", words: 1_000 },
    { file_ids: ["f2"], source_hash: "h2", words: 10_000 },
  ]
  const draft = (source_hash: string) =>
    ({ modules: [{ chapters: [{ source_hash }] }], unread_files: 0 }) as unknown as ReportContent

  it("allows for every line each chapter may have, by its length", () => {
    // 11,000 words = 14,850 tokens read. Lines: 20 + 24 and 40 + 24 = 108, at 120 tokens = 12,960 written.
    // Writing: 0.0297 + 0.1296. Checking: (29,700 + 12,960) x $0.10/M + 3,240 x $0.50/M = 0.004266 + 0.00162.
    expect(estimateReport(parts, null).usd).toBeCloseTo(0.165186, 10)
  })

  it("leaves out a chapter the draft already has, unless its passages changed", () => {
    // 10,000 words = 13,500 tokens, 64 lines = 7,680 tokens: 0.027 + 0.0768 + 0.003468 + 0.00096.
    expect(estimateReport(parts, draft("h1")).usd).toBeCloseTo(0.108228, 10)
    expect(estimateReport(parts, draft("old")).usd).toBeCloseTo(0.165186, 10)
  })

  it("the writer has the same limits", () => {
    for (const words of [0, 199, 225, 1_000, 1_974, 1_975, 50_000]) expect(teachingLines(words)).toBe(theirLines(words))
  })
})

it("loadWriteUpPlan answers for the kind asked for", async () => {
  const [report, overview] = await Promise.all([
    loadWriteUpPlan("report", BIZ, "c1"),
    loadWriteUpPlan("overview", BIZ, "c1"),
  ])
  expect(report.estimate(null)).toEqual(estimateReport((await loadReportPlan(BIZ, "c1")).parts, null))
  expect(overview.parts).toEqual((await loadOverviewPlan(BIZ, "c1")).parts)
  expect(overview.estimate(null).usd).not.toBe(report.estimate(null).usd)
})
