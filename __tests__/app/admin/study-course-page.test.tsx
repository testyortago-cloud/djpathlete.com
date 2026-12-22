// @vitest-environment jsdom
// The course page hands the areas of its own passages to the body-area buttons, and goes to the module a link names. The
// rest of the page has its own tests.
import { it, expect, vi, beforeEach } from "vitest"
import { render } from "@testing-library/react"
import { renderToStaticMarkup } from "react-dom/server"

const BIZ = "22222222-2222-2222-2222-222222222222"
const COURSE = "3f2504e0-4f89-11d3-9a0c-0305e82c3301"
const passageAreas = vi.fn()
const listFiles = vi.fn()

vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new Error("NEXT_NOT_FOUND")
  },
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}))
vi.mock("@/lib/permissions/guard", () => ({ requirePermission: async () => ({ user: { id: "me" } }) }))
vi.mock("@/lib/tenancy/resolve", () => ({ resolveAdminTenant: async () => ({ businessId: BIZ }) }))
vi.mock("@/lib/supabase", () => ({ createServiceRoleClient: () => "the client" }))
vi.mock("@/lib/db/study-courses", () => ({
  getStudyCourse: async () => ({ id: COURSE, title: "Upper body", source: null, notes: null, body_areas: ["knee"] }),
}))
vi.mock("@/lib/db/study-modules", () => ({ listStudyModules: async () => [{ id: "w1", title: "Week 1" }] }))
vi.mock("@/lib/db/study-lessons", () => ({ listStudyLessonsForCourse: async () => [] }))
vi.mock("@/lib/db/study-files", async (orig) => ({
  STUDY_READABLE_FROM: (await orig<typeof import("@/lib/db/study-files")>()).STUDY_READABLE_FROM,
  listStudyFiles: (...a: unknown[]) => listFiles(...a),
}))
vi.mock("@/lib/db/study-chunks", () => ({
  listStudyPassageIds: async () => [],
  listStudyPassageAreas: (...a: unknown[]) => passageAreas(...a),
}))
vi.mock("@/lib/db/study-outputs", () => ({
  getStudyOutput: async () => null,
  listTopicIdsFromCourse: async () => [],
  resolveStudySources: async () => new Map(),
}))
vi.mock("@/lib/db/study-topics", () => ({ listStudyTopics: async () => [] }))

import Page from "@/app/(admin)/admin/study/courses/[id]/page"

const show = async () => renderToStaticMarkup(await Page({ params: Promise.resolve({ id: COURSE }) }))
const passages = (n: number, ...body_areas: string[]) => Array(n).fill({ id: "p", file_id: "f", body_areas })

beforeEach(() => {
  vi.resetAllMocks()
  listFiles.mockResolvedValue([])
})

it("says what its files are about, from this course's passages only: not his own tag, not a stray one", async () => {
  // Without the course, every passage of the business would come back.
  passageAreas.mockImplementation(async (_client, biz, course) =>
    biz === BIZ && course === COURSE
      ? [...passages(18, "shoulder"), ...passages(4, "neck"), ...passages(1, "elbow"), ...passages(8)]
      : passages(50, "hip"),
  )
  expect(await show()).toContain(
    "Found in its files: Shoulder · Neck and upper back. Press a body area to add another.",
  )
})

it("says nothing when its files are about no area, or have not been read", async () => {
  passageAreas.mockResolvedValue(passages(5))
  expect(await show()).not.toContain("Found in its files")
  passageAreas.mockResolvedValue([])
  expect(await show()).not.toContain("Found in its files")
})

it("goes to the module that the link names, once: when he comes back, he is where he was", async () => {
  passageAreas.mockResolvedValue([])
  const went: string[] = []
  Element.prototype.scrollIntoView = function () {
    went.push(this.id)
  }
  history.replaceState(null, "", `/admin/study/courses/${COURSE}#module-w1`)
  const open = async () => render(await Page({ params: Promise.resolve({ id: COURSE }) }))
  const first = await open()
  expect(went).toEqual(["module-w1"])
  first.unmount()
  await open()
  expect(went).toEqual(["module-w1"])
})

it("offers Read files only for files it would send: never for one that could not be read", async () => {
  passageAreas.mockResolvedValue([])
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
  listFiles.mockResolvedValue([file("scan", "unreadable"), file("done", "ready")])
  expect(await show()).not.toContain("Read files")
  listFiles.mockResolvedValue([file("scan", "unreadable"), file("new", "uploaded")])
  expect(await show()).toContain("Read files")
})
