// @vitest-environment node
import { describe, it, expect } from "vitest"
import type { StudyOutput, StudySource } from "@/lib/db/study-outputs"
import { citedIds, toOverviewView, toSource } from "@/lib/study/overview-view"

const line = (text: string, ...cites: string[]) => ({ text, cites })
const content = {
  modules: [
    {
      module_id: "m1",
      title: "Module 1",
      source_hash: "h",
      dropped: 2,
      sections: [
        { key: "key_ideas", lines: [line("One.", "p1", "p2", "p3"), line("Two.", "gone", "gone-too")] },
        { key: "rules_of_thumb", lines: [] },
      ],
    },
    { module_id: null, title: "Other files", source_hash: "h", dropped: 1, sections: [] },
  ],
  course: { sections: [{ key: "key_ideas", lines: [line("All.", "p4")] }], dropped: 4 },
  unread_files: 6,
}
const output = (extra: Partial<StudyOutput> = {}) =>
  ({
    course_id: "c1",
    status: "ready",
    content,
    draft: { ...content, modules: [{ ...content.modules[0], title: "HALF WRITTEN" }] },
    error: null,
    dropped_lines: 99,
    run_token: "secret-key",
    generated_at: "2026-12-18T10:00:00Z",
    ...extra,
  }) as StudyOutput
const source = (
  fileId: string,
  fileName: string,
  page: number | null,
  seconds: number | null = null,
  pictureOf: string | null = null,
  until: number | null = null,
): StudySource => ({
  courseId: "c1",
  fileId,
  fileName,
  page,
  seconds,
  until,
  pictureOf,
})
const sources = new Map([
  ["p1", source("f1", "a.pdf", 4)],
  ["p2", source("f1", "a.pdf", 4)],
  ["p3", source("f2", "Lesson 2", null, 250.6, "p3", 338.25)],
  ["p4", source("f3", "notes.docx", null)],
])

const COURSE = "Knee rehab"
const picture = (id: string) => `/api/admin/study/passages/${id}/picture`

describe("toOverviewView", () => {
  it("links each source to its page or second, once, and says when a source is gone", () => {
    const { finished } = toOverviewView(output(), sources, COURSE)
    const base = "/admin/study/courses/c1/files"
    expect(finished!.modules[0].sections).toEqual([
      {
        key: "key_ideas",
        lines: [
          {
            text: "One.",
            sources: [
              { label: "a.pdf, page 4", href: `${base}/f1?page=4`, pictureUrl: null },
              { label: "Lesson 2, 4:10", href: `${base}/f2?t=250.6&to=338.25`, pictureUrl: picture("p3") },
            ],
          },
          { text: "Two.", sources: [{ label: "Source removed", href: null, pictureUrl: null }] },
        ],
      },
    ])
    expect(finished!.course[0].lines[0].sources).toEqual([
      { label: "notes.docx", href: `${base}/f3`, pictureUrl: null },
    ])
  })

  it("a video's passage with no end stored still links to its second", () => {
    expect(toSource(source("f2", "Lesson 2", null, 250.6)).href).toBe("/admin/study/courses/c1/files/f2?t=250.6")
  })

  it("two passages of one page stay one link, with the picture of the first that has one", () => {
    const page = (pictureOf: string | null) => source("f1", "a.pdf", 4, null, pictureOf)
    const shown = (p1: string | null, p2: string | null) =>
      toOverviewView(
        output(),
        new Map([
          ["p1", page(p1)],
          ["p2", page(p2)],
        ]),
        COURSE,
      ).finished!.modules[0].sections[0].lines[0].sources.map((s) => s.pictureUrl)
    // The third citation, p3, is gone here: "Source removed", with no picture.
    expect(shown("p1", "p1")).toEqual([picture("p1"), null])
    expect(shown(null, "p2")).toEqual([picture("p2"), null])
    expect(shown(null, null)).toEqual([null, null])
  })

  it("never hands over where a picture is stored, even if a source came with it", () => {
    const leaky = { ...source("f1", "a.pdf", 4, null, "p1"), snapshot_path: "study/biz/secret.webp" }
    const sent = JSON.stringify(toOverviewView(output(), new Map([["p1", leaky]]), COURSE))
    expect(sent).toContain(picture("p1"))
    expect(sent).not.toContain("secret.webp")
  })

  it("counts the lines left out of the finished overview, not of the run going on now", () => {
    expect(toOverviewView(output({ status: "generating" }), sources, COURSE)).toMatchObject({
      state: "writing",
      finished: { droppedLines: 7, unreadFiles: 6, madeOn: "18 Dec 2026" },
    })
  })

  it("never hands over the draft or the run's key", () => {
    const sent = JSON.stringify(toOverviewView(output({ status: "failed", error: "Why." }), sources, COURSE))
    expect(sent).toContain("Why.")
    expect(sent).toContain("Module 1")
    expect(sent).not.toContain("HALF WRITTEN")
    expect(sent).not.toContain("secret-key")
  })

  it("files in no module are Other files beside a module, and go by the course's name when they are all it has", () => {
    const titles = (modules: typeof content.modules) =>
      toOverviewView(output({ content: { ...content, modules } }), sources, COURSE).finished!.modules.map(
        (m) => m.title,
      )
    const [named, loose] = content.modules
    expect(titles([named, loose])).toEqual(["Module 1", "Other files"])
    expect(titles([loose])).toEqual([COURSE])
    expect(titles([named])).toEqual(["Module 1"])
  })

  it("has nothing finished before the first run ends", () => {
    expect(toOverviewView(output({ status: "queued", content: null }), new Map(), COURSE)).toEqual({
      state: "writing",
      reason: null,
      finished: null,
    })
  })
})

it("citedIds gathers every cited passage, modules and course", () => {
  expect(citedIds(content)).toEqual(["p1", "p2", "p3", "gone", "gone-too", "p4"])
  expect(citedIds(null)).toEqual([])
})
