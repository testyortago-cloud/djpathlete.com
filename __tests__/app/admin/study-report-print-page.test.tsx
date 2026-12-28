// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest"
import { renderToStaticMarkup } from "react-dom/server"

class NotFoundError extends Error {}
vi.mock("next/navigation", () => ({
  notFound: () => {
    throw new NotFoundError("NEXT_NOT_FOUND")
  },
}))
vi.mock("@/lib/permissions/guard", () => ({ requirePermission: vi.fn() }))
vi.mock("@/lib/tenancy/resolve", () => ({ resolveAdminTenant: vi.fn() }))
vi.mock("@/lib/db/study-courses", () => ({ getStudyCourse: vi.fn() }))
vi.mock("@/lib/db/study-outputs", () => ({ getStudyOutput: vi.fn(), resolveStudySources: vi.fn() }))

import { requirePermission } from "@/lib/permissions/guard"
import { resolveAdminTenant } from "@/lib/tenancy/resolve"
import { getStudyCourse } from "@/lib/db/study-courses"
import { getStudyOutput, resolveStudySources } from "@/lib/db/study-outputs"
import Page, { generateMetadata } from "@/app/(admin)/admin/study/courses/[id]/report/print/page"

const BIZ = "22222222-2222-2222-2222-222222222222"
const COURSE = "3f2504e0-4f89-11d3-9a0c-0305e82c3301"
const row = {
  course_id: COURSE,
  status: "ready",
  updated_at: "2026-12-18T10:00:00Z",
  content: {
    modules: [
      {
        module_id: "m1",
        title: "Module 1",
        source_hash: "h",
        chapters: [
          {
            file_ids: ["f1"],
            title: "Neck",
            source_hash: "h",
            dropped: 0,
            sections: [
              {
                key: "teaching",
                lines: [
                  { text: "A point.", cites: ["p1"] },
                  { text: "Another.", cites: ["p1"] },
                  { text: "From a deleted file.", cites: ["gone"] },
                ],
              },
            ],
          },
        ],
      },
    ],
    unread_files: 2,
  },
}
const show = async (id = COURSE) => renderToStaticMarkup(await Page({ params: Promise.resolve({ id }) }))

beforeEach(() => {
  vi.resetAllMocks()
  vi.mocked(resolveAdminTenant).mockResolvedValue({ businessId: BIZ, choices: [], isOperator: false })
  // Only this business has the course.
  vi.mocked(getStudyCourse).mockImplementation(
    async (biz, id) =>
      (biz === BIZ && id === COURSE ? { id, title: "My course" } : null) as Awaited<ReturnType<typeof getStudyCourse>>,
  )
  vi.mocked(getStudyOutput).mockResolvedValue(row as unknown as Awaited<ReturnType<typeof getStudyOutput>>)
  vi.mocked(resolveStudySources).mockResolvedValue(
    new Map([
      ["p1", { courseId: "c1", fileId: "f1", fileName: "a.pdf", page: 4, seconds: null, until: null, pictureOf: "p1" }],
    ]),
  )
})

describe("the report print page", () => {
  it("asks for the study permission before it reads anything", async () => {
    vi.mocked(requirePermission).mockRejectedValue(new Error("NO_ACCESS"))
    await expect(show()).rejects.toThrow("NO_ACCESS")
    expect(requirePermission).toHaveBeenCalledWith("study")
    expect(getStudyCourse).not.toHaveBeenCalled()
  })

  it("prints the report, read for this business, with sources as words and not as links", async () => {
    const html = await show()
    expect(html).toContain("My course</h2>")
    expect(html).toContain("Module 1</h3>")
    expect(html).toContain("Neck</h4>")
    expect(html).toContain("<p>A point. Another.</p>")
    expect(html.match(/a\.pdf, page 4/g)).toHaveLength(1)
    expect(html).toContain("Source removed")
    expect(html).toContain("2 files were not read yet when this was made.")
    expect(html).not.toContain("<a ")
    expect(html).not.toContain("<img")
    expect(getStudyOutput).toHaveBeenCalledWith(BIZ, COURSE, "report")
    expect(resolveStudySources).toHaveBeenCalledWith(BIZ, ["p1", "p1", "gone"])
  })

  it("of a course with no modules has the course's name once, at the top, and no Other files", async () => {
    const content = { ...row.content, modules: [{ ...row.content.modules[0], module_id: null, title: "Other files" }] }
    vi.mocked(getStudyOutput).mockResolvedValue({ ...row, content } as unknown as Awaited<
      ReturnType<typeof getStudyOutput>
    >)
    const html = await show()
    expect(html.match(/My course/g)).toHaveLength(1)
    expect(html).toContain("My course</h2>")
    expect(html).not.toContain("<h3")
    expect(html).not.toContain("Other files")
    expect(html).toContain("Neck</h4>")
  })

  it("of a course that is one file with the course's own name says it once", async () => {
    const [module] = row.content.modules
    const modules = [
      { ...module, module_id: null, title: "Other files", chapters: [{ ...module.chapters[0], title: "My course" }] },
    ]
    vi.mocked(getStudyOutput).mockResolvedValue({ ...row, content: { ...row.content, modules } } as unknown as Awaited<
      ReturnType<typeof getStudyOutput>
    >)
    expect((await show()).match(/My course/g)).toHaveLength(1)
  })

  it("is named after the course, for the saved file, and only for someone who may see it", async () => {
    const title = () => generateMetadata({ params: Promise.resolve({ id: COURSE }) })
    expect(await title()).toEqual({ title: { absolute: "My course - Report" } })
    vi.mocked(resolveAdminTenant).mockResolvedValue({ businessId: "other", choices: [], isOperator: false })
    await expect(title()).rejects.toThrow(NotFoundError)
    vi.mocked(requirePermission).mockRejectedValue(new Error("NO_ACCESS"))
    await expect(title()).rejects.toThrow("NO_ACCESS")
  })

  it("an id that is not one is a 404 that never reaches the database", async () => {
    await expect(show("nope")).rejects.toThrow(NotFoundError)
    expect(getStudyCourse).not.toHaveBeenCalled()
  })

  it("another business's course is a 404, and its report is not read", async () => {
    vi.mocked(resolveAdminTenant).mockResolvedValue({ businessId: "other", choices: [], isOperator: false })
    await expect(show()).rejects.toThrow(NotFoundError)
    expect(getStudyOutput).not.toHaveBeenCalled()
  })

  it.each([
    ["no report", null],
    ["a first one still being written", { ...row, status: "generating", content: null }],
  ])("with %s: says to make it first, with the way back and nothing to print", async (_name, output) => {
    vi.mocked(getStudyOutput).mockResolvedValue(output as unknown as Awaited<ReturnType<typeof getStudyOutput>>)
    vi.mocked(resolveStudySources).mockResolvedValue(new Map())
    const html = await show()
    expect(html).toContain("Make the report first.")
    expect(html).toContain(`href="/admin/study/courses/${COURSE}"`)
    expect(html).not.toContain("print-document")
  })
})
