// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest"

const getOutputMock = vi.fn()
vi.mock("@/lib/db/study-outputs", () => ({ getStudyOutput: (...a: unknown[]) => getOutputMock(...a) }))
vi.mock("@/lib/supabase", () => ({ createServiceRoleClient: () => ({}) }))

import { audioChapters, estimateAudio, loadAudioPlan, USD_PER_MINUTE, type AudioDraft } from "@/lib/study/audio-plan"
import { REPORT_FIRST, toAudioView } from "@/lib/study/audio-view"
import type { StudyOutput } from "@/lib/db/study-outputs"
import { citedIds } from "@/lib/study/overview-view"
import type { ReportContent } from "@/lib/study/report-plan"
import { audioChapters as theirs, REPORT_FIRST as THEIRS } from "@/functions/src/study/generate-audio"
import { VOICE } from "@/functions/src/study/speak"

const line = (text: string, ...cites: string[]) => ({ text, cites })
const report = {
  modules: [
    {
      chapters: [
        {
          title: "Neck",
          sections: [
            { key: "teaching", lines: [line("One two three.", "p1", "p2")] },
            { key: "tests_and_exercises", lines: [] },
            { key: "rules_of_thumb", lines: [line("Four five.", "p3")] },
          ],
        },
        { title: "Empty", sections: [{ key: "teaching", lines: [] }] },
      ],
    },
    { chapters: [{ title: "Hip joint", sections: [{ key: "teaching", lines: [line("Six.", "p4")] }] }] },
    { chapters: [] },
  ],
  unread_files: 3,
} as unknown as ReportContent

beforeEach(() => void getOutputMock.mockResolvedValue({ content: report }))

describe("loadAudioPlan", () => {
  it("has the report's chapters that have lines, the same ones the writer speaks", async () => {
    const { parts, unreadFiles } = await loadAudioPlan("biz", "c1")
    expect(getOutputMock).toHaveBeenCalledWith("biz", "c1", "report")
    expect(parts.map((p) => [p.words, p.lines])).toEqual([
      [6, 2],
      [3, 1],
    ])
    expect(unreadFiles).toBe(0)
    expect(audioChapters(report)).toEqual(theirs(report as never))
    expect(parts.map((p) => p.source_hash)).toEqual(theirs(report as never).map((c) => c.source_hash))
  })

  it("a changed word, source or title is another chapter", () => {
    const hash = (change: (r: ReportContent) => void) => {
      const r = structuredClone(report)
      change(r)
      return audioChapters(r)[0].source_hash
    }
    const all = [
      hash(() => {}),
      hash((r) => void (r.modules[0].chapters[0].title = "Neck 2")),
      hash((r) => void (r.modules[0].chapters[0].sections[0].lines[0].text = "One two four.")),
      hash((r) => void r.modules[0].chapters[0].sections[0].lines[0].cites.pop()),
    ]
    expect(new Set(all).size).toBe(4)
  })
})

describe("estimateAudio", () => {
  const parts = [
    { source_hash: "h1", words: 1_200, lines: 60 },
    { source_hash: "h2", words: 600, lines: 30 },
  ]
  const draft = (...chapters: Partial<AudioDraft["chapters"][number]>[]) =>
    ({ chapters: chapters.map((c) => ({ fallback_lines: 0, pieces: [], ...c })) }) as AudioDraft
  const words = (n: number) => Array(n).fill("word").join(" ")

  it("counts rewording every line and speaking every word", () => {
    expect(estimateAudio(parts, null).usd).toBeCloseTo(90 * 0.00335 + (1_800 / 110) * 0.0136, 10)
  })

  it("leaves out a script that is made, and the pieces of it that are spoken", () => {
    const scripted = draft({ source_hash: "h1", lines: [words(1_300)] })
    expect(estimateAudio(parts, scripted).usd).toBeCloseTo(30 * 0.00335 + (1_900 / 110) * 0.0136, 10)
    const spoken = draft({ source_hash: "h1", lines: [words(1_300)], pieces: [{ words: 1_190 } as never] })
    expect(estimateAudio(parts, spoken).usd).toBeCloseTo(30 * 0.00335 + (710 / 110) * 0.0136, 10)
    // The report has changed since: that chapter is made again.
    expect(estimateAudio(parts, draft({ ...spoken.chapters[0], source_hash: "old" })).usd).toBeCloseTo(
      estimateAudio(parts, null).usd,
      10,
    )
  })

  it("has the writer's price, and its words for a missing report", () => {
    expect(USD_PER_MINUTE).toBeCloseTo(VOICE.usdPerSecond * 60, 10)
    expect(REPORT_FIRST).toBe(THEIRS)
  })
})

describe("toAudioView", () => {
  const content = {
    audio_path: "study/secret/path.mp3",
    seconds: 70,
    report_generated_at: "R1",
    chapters: [
      {
        title: "Neck",
        start_seconds: 12.5,
        lines: [{ text: "Neck.", cites: [], heading: true }, line("Hold.", "p1"), line("Old.", "gone")],
      },
    ],
    fallback_lines: 4,
  }
  const output = (extra = {}) =>
    ({
      course_id: "c1",
      status: "ready",
      content,
      error: null,
      generated_at: "2026-12-18T10:00:00+00:00",
      ...extra,
    }) as StudyOutput<"audio">
  const sources = new Map([
    ["p1", { courseId: "c1", fileId: "f1", fileName: "a.pdf", page: 4, seconds: null, until: null, pictureOf: null }],
  ])

  it("has each line with its sources, and never where the file is", () => {
    const view = toAudioView(output(), sources, { generated_at: "R1" })
    expect(view.finished).toMatchObject({ madeOn: "18 Dec 2026", droppedLines: 0, unreadFiles: 0, seconds: 70 })
    expect(view.finished!.url).toBe("/api/admin/study/courses/c1/audio?made=2026-12-18T10%3A00%3A00%2B00%3A00")
    expect(view.finished!.chapters).toEqual([
      {
        title: "Neck",
        start: 12.5,
        lines: [
          { text: "Neck.", heading: true, sources: [] },
          { text: "Hold.", heading: false, sources: [expect.objectContaining({ label: "a.pdf, page 4" })] },
          { text: "Old.", heading: false, sources: [expect.objectContaining({ label: "Source removed", href: null })] },
        ],
      },
    ])
    expect(JSON.stringify(view)).not.toContain("secret")
    expect(citedIds(content as never)).toEqual(["p1", "gone"])
  })

  it.each([
    ["R1", false],
    ["R2", true],
  ])("with the report made at %s, changed is %s", (generated_at, changed) => {
    expect(toAudioView(output(), sources, { generated_at }).finished!.reportChanged).toBe(changed)
  })
})
