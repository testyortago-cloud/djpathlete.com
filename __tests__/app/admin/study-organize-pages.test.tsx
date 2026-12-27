// @vitest-environment jsdom
// The two pages where things are organized. Only the session, the data layer and the board itself are faked.
import { describe, it, expect, vi, beforeEach } from "vitest"
import { render, screen } from "@testing-library/react"
import { ADMIN, BIZ, CLIENT, COURSE, STAFF_NO_STUDY, STAFF_STUDY } from "@/__tests__/helpers/study-route"

class NotFoundError extends Error {}
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`redirect ${to}`)
  },
  notFound: () => {
    throw new NotFoundError("NEXT_NOT_FOUND")
  },
}))
vi.mock("@/lib/auth", () => ({ auth: vi.fn() }))
vi.mock("@/lib/supabase", () => ({ createServiceRoleClient: () => "the client" }))
vi.mock("@/lib/tenancy/resolve", () => ({ resolveAdminTenant: vi.fn() }))
vi.mock("@/lib/db/study-chunks", () => ({ listStudyFirstPassages: vi.fn() }))
vi.mock("@/lib/db/study-courses", () => ({ getStudyCourse: vi.fn(), listStudyCourses: vi.fn() }))
vi.mock("@/lib/db/study-files", () => ({ listStudyFiles: vi.fn() }))
vi.mock("@/lib/db/study-folders", () => ({ listStudyFolders: vi.fn() }))
vi.mock("@/lib/db/study-lessons", () => ({ listStudyLessonsForCourse: vi.fn() }))
vi.mock("@/lib/db/study-modules", () => ({ listStudyModules: vi.fn() }))
const board = vi.fn()
vi.mock("@/components/admin/study/Arrange", () => ({
  Arrange: (props: unknown) => {
    board(props)
    return <p>the board</p>
  },
}))

import { auth } from "@/lib/auth"
import { listStudyFirstPassages } from "@/lib/db/study-chunks"
import { getStudyCourse, listStudyCourses } from "@/lib/db/study-courses"
import { listStudyFiles } from "@/lib/db/study-files"
import { listStudyFolders } from "@/lib/db/study-folders"
import { listStudyLessonsForCourse } from "@/lib/db/study-lessons"
import { listStudyModules } from "@/lib/db/study-modules"
import { resolveAdminTenant } from "@/lib/tenancy/resolve"
import OrganizePage from "@/app/(admin)/admin/study/organize/page"
import OrganizeCoursePage from "@/app/(admin)/admin/study/courses/[id]/organize/page"

const answer = (mock: unknown, value: unknown) => vi.mocked(mock as () => Promise<unknown>).mockResolvedValue(value)
const openAll = async () => render(await OrganizePage())
const openCourse = async (id = COURSE) => render(await OrganizeCoursePage({ params: Promise.resolve({ id }) }))
const OF_COURSE = [listStudyModules, listStudyLessonsForCourse, listStudyFiles]
const READERS = [getStudyCourse, listStudyCourses, listStudyFolders, listStudyFirstPassages, ...OF_COURSE]
const file = (id: string, original_name: string, over: object = {}) => ({
  ...{ id, original_name, kind: "pdf", module_id: null, lesson_id: null },
  ...over,
})

beforeEach(() => {
  vi.resetAllMocks()
  answer(auth, ADMIN)
  answer(resolveAdminTenant, { businessId: BIZ, choices: [], isOperator: false })
  answer(listStudyFolders, [{ id: "d1", title: "Lower body" }])
  answer(listStudyCourses, [
    { id: "a", title: "Knee pain", source: "A mentor", folder_id: "d1" },
    { id: "b", title: "Neck", source: null, folder_id: null },
  ])
  answer(getStudyCourse, { id: COURSE, title: "Legs" })
  answer(listStudyModules, [
    { id: "m1", title: "Week 1" },
    { id: "m2", title: "Week 2" },
    { id: "m3", title: "Week 3" },
  ])
  answer(listStudyLessonsForCourse, [
    { id: "l1", module_id: "m1" },
    { id: "l2", module_id: "m2" },
    { id: "l3", module_id: "m2" },
  ])
  answer(listStudyFiles, [
    file("f1", "in a lesson.pdf", { module_id: "m1", lesson_id: "l1" }),
    file("f2", "of the module.pdf", { module_id: "m1" }),
    file("f3", "1785189734852.jpg", { kind: "image" }),
    file("f4", "not read.png", { kind: "image" }),
  ])
  answer(listStudyFirstPassages, [
    { file_id: "f2", text: "The words of a PDF" },
    { file_id: "f3", text: `Hamstring\n\nchecklist ${"word ".repeat(40)}` },
  ])
})

describe.each([
  ["of all courses", openAll],
  ["of one course", openCourse],
])("the page %s", (_name, open) => {
  it.each([
    ["nobody signed in", null, "redirect /login"],
    ["a client", CLIENT, "redirect /client/dashboard"],
    ["staff without the study permission", STAFF_NO_STUDY, "redirect /admin/no-access?from=study"],
  ])("sends %s away before anything is read", async (_who, session, where) => {
    answer(auth, session)
    await expect(open()).rejects.toThrow(where)
    for (const reader of [resolveAdminTenant, ...READERS]) expect(reader).not.toHaveBeenCalled()
  })

  it("lets staff with the study permission in", async () => {
    answer(auth, STAFF_STUDY)
    await open()
    expect(screen.getByText("the board")).toBeTruthy()
  })
})

describe("the page of all courses", () => {
  it("has each course in its folder as it is saved, of this business", async () => {
    await openAll()
    expect(board).toHaveBeenCalledWith({
      items: [
        { id: "a", name: "Knee pain", under: "A mentor" },
        { id: "b", name: "Neck", under: undefined },
      ],
      start: { groups: [{ id: "d1", title: "Lower body" }], place: { a: "d1", b: null } },
      back: "/admin/study",
    })
    expect(listStudyCourses).toHaveBeenCalledWith(BIZ)
    expect(listStudyFolders).toHaveBeenCalledWith(BIZ)
  })

  it("says so when there are none", async () => {
    answer(listStudyCourses, [])
    await openAll()
    expect(screen.getByText("There are no courses to organize yet. Add one on the Study page first.")).toBeTruthy()
    expect(board).not.toHaveBeenCalled()
  })
})

describe("the page of one course", () => {
  it("has each file in its module. One in a lesson is not there: its module says that it stays", async () => {
    await openCourse()
    expect(board.mock.calls[0][0]).toMatchObject({
      courseId: COURSE,
      back: `/admin/study/courses/${COURSE}`,
      start: {
        groups: [
          { id: "m1", title: "Week 1", stays: "1 lesson with 1 file. It stays in this module." },
          { id: "m2", title: "Week 2", stays: "2 lessons with 0 files. They stay in this module." },
          { id: "m3", title: "Week 3", stays: undefined },
        ],
        place: { f2: "m1", f3: null, f4: null },
      },
    })
    expect(getStudyCourse).toHaveBeenCalledWith(BIZ, COURSE)
    for (const reader of OF_COURSE) expect(reader).toHaveBeenCalledWith(BIZ, COURSE)
    expect(listStudyFirstPassages).toHaveBeenCalledWith("the client", BIZ, COURSE)
  })

  it("says what is in a picture, which has a number for a name. A PDF's name is enough", async () => {
    await openCourse()
    const [pdf, picture, unread] = board.mock.calls[0][0].items
    expect(pdf).toEqual({ id: "f2", name: "of the module.pdf", under: undefined })
    expect(picture.under).toMatch(/^Hamstring checklist word .*…$/)
    expect(picture.under.length).toBeLessThanOrEqual(91)
    expect(unread.under).toBeUndefined()
  })

  it.each([
    ["is not his", COURSE],
    ["has an id that is none", "nope"],
  ])("is not found when the course %s", async (_why, id) => {
    answer(getStudyCourse, null)
    await expect(openCourse(id)).rejects.toThrow(NotFoundError)
    for (const reader of OF_COURSE) expect(reader).not.toHaveBeenCalled()
  })

  it.each([
    [[], "This course has no files yet. Add some on its page first."],
    [
      [file("f1", "a.pdf", { module_id: "m1", lesson_id: "l1" })],
      "Every file of this course is in a lesson, so there is nothing to sort here.",
    ],
  ])("says why there is nothing to sort", async (files, said) => {
    answer(listStudyFiles, files)
    await openCourse()
    expect(screen.getByText(said)).toBeTruthy()
    expect(board).not.toHaveBeenCalled()
  })
})
