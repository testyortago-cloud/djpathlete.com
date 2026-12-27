// @vitest-environment node
import { afterAll, beforeAll, describe, it, expect, vi } from "vitest"
import { BIZ, client, TABLES } from "@/__tests__/helpers/study-course-tables"

vi.mock("@/lib/supabase", () => ({ createServiceRoleClient: () => client }))

import {
  estimateReport,
  LIST_LINES,
  loadReportPlan,
  loadWriteUpPlan,
  teachingLines,
  type ReportContent,
} from "@/lib/study/report-plan"
import { countWords, loadOverviewPlan } from "@/lib/study/overview-plan"
import {
  groupChapters,
  RULE_LINES,
  teachingLines as theirLines,
  TEST_LINES,
} from "@/functions/src/study/generate-report"
import { loadPassages, type LoadedPassage } from "@/functions/src/study/load-passages"

describe("loadReportPlan", () => {
  const kinds = new Map(TABLES.study_files.map((f) => [f, f.kind]))
  const setKind = (pictures: string[]) => {
    for (const f of TABLES.study_files) f.kind = pictures.includes(f.id as string) ? "image" : "pdf"
  }
  // In reading order: m-b has f6 (a lesson), f5 (another lesson), f4 (no lesson); m-a has f3 ("Lesson 2"), f2 ("Lesson 10"); then f1 in no module.
  beforeAll(() => setKind(["f6", "f5", "f4", "f3", "f2", "f1"]))
  afterAll(() => kinds.forEach((kind, f) => (f.kind = kind)))

  async function theirs() {
    const modules = new Map<string | null, LoadedPassage[]>()
    for (const p of await loadPassages(client as never, { businessId: BIZ, courseId: "c1" })) {
      modules.set(p.module_id, [...(modules.get(p.module_id) ?? []), p])
    }
    return [...modules.values()].flatMap(groupChapters).map(({ file_ids, source_hash, words, passages }) => ({
      file_ids,
      source_hash,
      words,
      longest: Math.max(...passages.map((p) => countWords([p]))),
    }))
  }

  it("has exactly the chapters the writer makes, so the cost is for what is really written", async () => {
    const { parts, unreadFiles } = await loadReportPlan(BIZ, "c1")
    expect(parts).toEqual(await theirs())
    expect(parts.map((p) => p.file_ids)).toEqual([["f6"], ["f5"], ["f4"], ["f3", "f2"], ["f1"]])
    expect(parts.map((p) => p.words)).toEqual([12, 12, 12, 24, 12])
    // f7 is being read; f8 failed, so it is not waiting and is not "not read yet".
    expect(unreadFiles).toBe(1)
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
    { file_ids: ["f1"], source_hash: "h1", words: 1_000, longest: 250 },
    { file_ids: ["f2"], source_hash: "h2", words: 10_000, longest: 400 },
  ]
  const draft = (source_hash: string) =>
    ({ modules: [{ chapters: [{ source_hash }] }], unread_files: 0 }) as unknown as ReportContent

  it("allows for every line each chapter may have, by its length, and for starting each chapter", () => {
    // 11,000 words = 29,700 tokens read. Lines: 20 + 24 and 40 + 24 = 108, at 75 tokens, and 3,000 a chapter = 14,100.
    // Writing: 0.0594 + 0.141. Checking, each line with its chapter's longest passage, 675 and 1,080 tokens:
    // 44 x 0.00225 + 64 x 0.00306 = 0.29484.
    expect(estimateReport(parts, null).usd).toBeCloseTo(0.49524, 10)
  })

  it("leaves out a chapter the draft already has, unless its passages changed", () => {
    // 10,000 words = 27,000 tokens, 64 lines = 7,800 tokens: 0.054 + 0.078, and 64 x 0.00306 for the check.
    expect(estimateReport(parts, draft("h1")).usd).toBeCloseTo(0.32784, 10)
    expect(estimateReport(parts, draft("old")).usd).toBeCloseTo(0.49524, 10)
  })

  it("the writer has the same limits", () => {
    for (const words of [0, 199, 225, 1_000, 1_974, 1_975, 50_000]) expect(teachingLines(words)).toBe(theirLines(words))
    expect(LIST_LINES).toBe(TEST_LINES + RULE_LINES)
  })

  it.each([
    ["one dense page, all that Try again has left", 340, 2_400, 340, 2_400],
    ["a long page among many title slides", 3_040, 18_600, 280, 1_760],
  ])("is not under the worst there can be for %s: every line allowed, with the longest passage", (_n, ...sizes) => {
    const [words, chars, longest, longestChars] = sizes
    // Going by the real model: a token is 2.2 characters at the least, a line takes 210 tokens more to check and 16 to
    // answer, the writer's own text is 1,500, and a line takes 70 to write, thinking included.
    const lines = teachingLines(words) + LIST_LINES
    const read = chars / 2.2 + 1_500 + lines * (longestChars / 2.2 + 210)
    const worst = (read * 2 + lines * (70 + 16) * 10) / 1e6
    const left = [...parts, { file_ids: ["f3"], source_hash: "h3", words, longest }]
    const done = { modules: [{ chapters: parts }], unread_files: 0 } as unknown as ReportContent
    expect(estimateReport(left, done).usd).toBeGreaterThan(worst)
  })

  it("leaves room for what real runs used", () => {
    const course = (words: number[]) =>
      estimateReport(
        words.map((w, i) => ({ file_ids: [`f${i}`], source_hash: `h${i}`, words: w, longest: 400 })),
        null,
      ).usd
    // 18 December 2026, the dev course's 8 chapters: the writing cost up to $0.2563, and
    // checking 249 lines with Sonnet about $0.25.
    expect(course([4148, 1936, 3039, 1447, 3468, 793, 777, 351])).toBeGreaterThan((0.2563 + 0.25) * 1.5)
    // One overview module of 23 lines used about 5,000 tokens: the shortest chapter may have 28 lines.
    expect(course([0])).toBeGreaterThan((5_000 * 10) / 1_000_000)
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
