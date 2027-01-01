// @vitest-environment jsdom
// The course page hands the areas of its own passages to the body-area buttons, and goes to the module a link names. The
// rest of the page has its own tests.
import { it, expect, vi, beforeEach } from "vitest"
import { cleanup, fireEvent, render, screen } from "@testing-library/react"
import { renderToStaticMarkup } from "react-dom/server"

const BIZ = "22222222-2222-2222-2222-222222222222"
const COURSE = "3f2504e0-4f89-11d3-9a0c-0305e82c3301"
const passageAreas = vi.fn()
/** When he ticked that he may keep a copy. */
let saidOn: string | null = null
const listFiles = vi.fn()
const summaries = vi.fn()

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND")
  },
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}))
vi.mock("@/lib/permissions/guard", () => ({ requirePermission: async () => ({ user: { id: "me" } }) }))
vi.mock("@/lib/tenancy/resolve", () => ({ resolveAdminTenant: async () => ({ businessId: BIZ }) }))
vi.mock("@/lib/supabase", () => ({ createServiceRoleClient: () => "the client" }))
const OWN_AREA = vi.hoisted(() => ({ code: "own-0a1b2c3d", label: "Calf and shin" }) as const)
vi.mock("@/lib/db/study-areas", async () => {
  const { STUDY_BODY_AREAS } = await import("@/lib/study/body-areas")
  return { listStudyAreas: async () => [...STUDY_BODY_AREAS, OWN_AREA] }
})
vi.mock("@/lib/db/study-courses", () => ({
  getStudyCourse: async () => ({
    id: COURSE,
    title: "Upper body",
    source: null,
    notes: null,
    body_areas: ["knee"],
    terms_ok_at: saidOn,
  }),
  listStudyCourses: async () => [
    { id: COURSE, title: "Upper body" },
    { id: "other", title: "The neck" },
  ],
}))
vi.mock("@/lib/db/study-modules", () => ({ listStudyModules: async () => modules }))
vi.mock("@/lib/db/study-lessons", () => ({ listStudyLessonsForCourse: async () => [] }))
vi.mock("@/lib/db/study-files", async (orig) => ({
  STUDY_READABLE_FROM: (await orig<typeof import("@/lib/db/study-files")>()).STUDY_READABLE_FROM,
  listStudyFiles: (...a: unknown[]) => listFiles(...a),
  listStudyFileSummaries: (...a: unknown[]) => summaries(...a),
}))
vi.mock("@/lib/db/study-chunks", () => ({
  listStudyPassageIds: async () => [],
  listStudyPassageAreas: (...a: unknown[]) => passageAreas(...a),
}))
let modules: { id: string; title: string }[] = []
/** What has been written of the course, by kind. */
let outputs: Record<string, unknown> = {}
const lineFlags = vi.fn()
vi.mock("@/lib/db/study-line-flags", () => ({ getStudyLineFlags: (...a: unknown[]) => lineFlags(...a) }))
vi.mock("@/lib/db/study-outputs", () => ({
  getStudyOutput: async (_biz: string, _course: string, kind: string) => outputs[kind] ?? null,
  listTopicIdsFromCourse: async () => [],
  resolveStudySources: async () => new Map(),
}))
vi.mock("@/lib/db/study-topics", () => ({ listStudyTopics: async () => [] }))

import Page from "@/app/(admin)/admin/study/courses/[id]/page"

const show = async () => renderToStaticMarkup(await Page({ params: Promise.resolve({ id: COURSE }) }))
const passages = (n: number, ...body_areas: string[]) => Array(n).fill({ id: "p", file_id: "f", body_areas })

beforeEach(() => {
  vi.resetAllMocks()
  outputs = {}
  modules = [{ id: "w1", title: "Week 1" }]
  sessionStorage.clear()
  listFiles.mockResolvedValue([])
  summaries.mockResolvedValue([])
})

it("says what its files are about, from this course's passages only: not his own tag, not a stray one", async () => {
  // Without the course, every passage of the business would come back.
  passageAreas.mockImplementation(async (_client, biz, course) =>
    biz === BIZ && course === COURSE
      ? [...passages(18, "shoulder"), ...passages(4, "neck"), ...passages(1, "elbow"), ...passages(8)]
      : passages(50, "hip"),
  )
  const { container } = render(await Page({ params: Promise.resolve({ id: COURSE }) }))
  const names = (sel: string) => [...container.querySelectorAll(sel)].map((b) => b.textContent)
  // Knee is his own tag: pressed, but not found, so he can still switch it off.
  expect(names('button[aria-pressed="true"]')).toEqual(["Knee", "Shoulder", "Neck and upper back"])
  expect(names('button[aria-disabled="true"]')).toEqual(["Shoulder", "Neck and upper back"])
  expect(container.textContent).toContain("Study found these in its files. Press another area to add it.")
})

it("says nothing when its files are about no area, or have not been read", async () => {
  passageAreas.mockResolvedValue(passages(5))
  expect(await show()).not.toContain("Study found these in its files")
  passageAreas.mockResolvedValue([])
  expect(await show()).not.toContain("Study found these in its files")
})

it("goes to the module that the link names, on its Files tab, once: when he comes back, he is where he was", async () => {
  passageAreas.mockResolvedValue([])
  // A read file: nothing needs him, so without the link the page would open on Overview, with the module hidden.
  listFiles.mockResolvedValue([
    {
      id: "f1",
      business_id: BIZ,
      course_id: COURSE,
      module_id: "w1",
      lesson_id: null,
      kind: "pdf",
      original_name: "a.pdf",
      size_bytes: 10,
      source_url: null,
      status: "ready",
      status_reason: null,
      created_at: new Date().toISOString(),
    },
  ])
  // jsdom has no layout: note whether the module could be seen when it was gone to.
  const went: string[] = []
  Element.prototype.scrollIntoView = function () {
    went.push(this.closest("[hidden]") ? `${this.id} (hidden)` : this.id)
  }
  history.replaceState(null, "", `/admin/study/courses/${COURSE}#module-w1`)
  const open = async () => render(await Page({ params: Promise.resolve({ id: COURSE }) }))
  const first = await open()
  // GoToPlace tries first, while Files is still shut; then the page opens Files and goes there.
  expect(went.at(-1)).toBe("module-w1")
  const times = went.length
  first.unmount()
  await open()
  expect(went).toHaveLength(times)
})

// C6. The server refuses a file for a course he has not said it for, so then the box must be there.
it("asks if he may keep a copy only on a course he has not said it for", async () => {
  passageAreas.mockResolvedValue([])
  saidOn = null
  expect(await show()).toContain("allowed to keep a copy of this course")
  saidOn = "2026-12-22T10:00:00Z"
  const html = await show()
  expect(html).not.toContain("allowed to keep a copy of this course")
  expect(html).toContain("You said you may keep a copy of this course.")
})

const file = (id: string, status: string) => ({
  id,
  business_id: BIZ,
  course_id: COURSE,
  module_id: null,
  lesson_id: null,
  kind: "pdf",
  original_name: `${id}.pdf`,
  size_bytes: 10,
  source_url: null,
  status,
  status_reason: null,
  created_at: new Date().toISOString(),
})

it("says so when he adds a file that he has, in this course or in another one of this business", async () => {
  passageAreas.mockResolvedValue([])
  listFiles.mockResolvedValue([])
  summaries.mockImplementation(async (biz) =>
    biz === BIZ ? [file("deck", "ready"), { ...file("neck", "ready"), course_id: "other" }] : [],
  )
  render(await Page({ params: Promise.resolve({ id: COURSE }) }))
  const files = ["deck.pdf", "neck.pdf", "new.pdf"].map((name) => new File([new Uint8Array(10)], name))
  fireEvent.change(screen.getByLabelText("Files to add"), { target: { files } })
  expect((await screen.findAllByText(/^You already have this/)).map((e) => e.parentElement!.textContent)).toEqual([
    `deck.pdfYou already have this in "Upper body".`,
    `neck.pdfYou already have this in "The neck".`,
  ])
})

it("offers Read files only for files it would send: never for one that could not be read", async () => {
  passageAreas.mockResolvedValue([])
  listFiles.mockResolvedValue([file("scan", "unreadable"), file("done", "ready")])
  expect(await show()).not.toContain("Read files")
  listFiles.mockResolvedValue([file("scan", "unreadable"), file("new", "uploaded")])
  expect(await show()).toContain("Read files")
})

it("shows on each tab what he flagged in that write-up, read for this business", async () => {
  passageAreas.mockResolvedValue([])
  const made = "2026-12-18T10:00:00Z"
  const same = { status: "ready", error: null, course_id: COURSE, generated_at: made, updated_at: made }
  const sections = [{ key: "rules_of_thumb", lines: [{ text: "A line.", cites: [] }] }]
  const module = { module_id: null, title: "Other files", source_hash: "h", dropped: 0 }
  const chapter = { title: "Neck", file_ids: [], source_hash: "h", dropped: 0, sections }
  outputs = {
    overview: { ...same, id: "o-1", content: { modules: [{ ...module, sections }], course: null, unread_files: 0 } },
    report: { ...same, id: "r-1", content: { modules: [{ ...module, chapters: [chapter] }], unread_files: 0 } },
    audio: {
      ...same,
      id: "a-1",
      content: {
        audio_path: "a.mp3",
        seconds: 9,
        report_generated_at: made,
        chapters: [
          {
            title: "Neck",
            start_seconds: 0,
            lines: [{ text: "Neck.", cites: [], heading: true }, sections[0].lines[0]],
          },
        ],
      },
    },
  }
  lineFlags.mockImplementation(async (biz, id) => ({
    outputId: id,
    lines: biz === BIZ ? { "A line.": `Note of ${id}` } : {},
  }))
  render(await Page({ params: Promise.resolve({ id: COURSE }) }))
  for (const [tab, id] of [
    ["Overview", "o-1"],
    ["Report", "r-1"],
    ["Listen", "a-1"],
  ]) {
    fireEvent.mouseDown(screen.getByRole("tab", { name: tab }), { button: 0 })
    expect(screen.getByRole("tabpanel").textContent).toContain(`Your note: Note of ${id}`)
    // A write-up of files in no module, and nothing else, goes by the course's name. A listening script has file names.
    const named = tab === "Listen" ? 0 : 1
    expect(screen.queryAllByRole("heading", { name: "Upper body", level: 3 })).toHaveLength(named)
    expect(screen.queryByRole("heading", { name: "Other files" })).toBeNull()
  }
  cleanup()
})

it("in a course with no modules, says that its files have changed by the course's name", async () => {
  modules = []
  passageAreas.mockResolvedValue([])
  const same = { status: "ready", error: null, course_id: COURSE, updated_at: "2026-12-18T10:00:00Z" }
  const module = { module_id: null, title: "Other files", source_hash: "h", dropped: 0 }
  outputs = {
    overview: {
      ...same,
      id: "o-1",
      content: { modules: [{ ...module, sections: [] }], course: null, unread_files: 0 },
    },
    report: { ...same, id: "r-1", content: { modules: [{ ...module, chapters: [] }], unread_files: 0 } },
  }
  render(await Page({ params: Promise.resolve({ id: COURSE }) }))
  for (const tab of ["Overview", "Report"]) {
    fireEvent.mouseDown(screen.getByRole("tab", { name: tab }), { button: 0 })
    expect(screen.getByRole("tabpanel").textContent).toContain("No files ready in: Upper body")
  }
  cleanup()
})
