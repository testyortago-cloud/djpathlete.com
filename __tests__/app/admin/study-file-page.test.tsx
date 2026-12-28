// @vitest-environment jsdom
// A source link to a video or a Loom, from the write-up to the lines it marks on the file's page.
import { describe, it, expect, vi, beforeEach } from "vitest"
import { render, screen } from "@testing-library/react"

const C = "00000000-0000-4000-8000-0000000000c1"
const F = "00000000-0000-4000-8000-0000000000f1"
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }), notFound: vi.fn() }))
vi.mock("@/lib/permissions/guard", () => ({ requirePermission: vi.fn() }))
vi.mock("@/lib/tenancy/resolve", () => ({ resolveAdminTenant: async () => ({ businessId: "biz-1" }) }))
const file = { id: F, course_id: C, kind: "loom", status: "ready", status_reason: null, source_url: null }
vi.mock("@/lib/db/study-files", () => ({ getStudyFile: async () => ({ ...file, original_name: "Talk" }) }))
const segments = [
  { start: 0, end: 250.6, text: "Before." },
  { start: 250.6, end: 300, text: "First." },
  { start: 300, end: 338.25, text: "Last." },
  { start: 338.25, end: 400, text: "After." },
]
vi.mock("@/lib/study/file-pages", () => ({
  loadStudyFilePages: async () => ({ file, pages: [], sections: [], segments }),
}))

import AdminStudyFilePage from "@/app/(admin)/admin/study/courses/[id]/files/[fileId]/page"
import { toSource } from "@/lib/study/overview-view"

const open = async (searchParams: Record<string, string>) => {
  render(
    await AdminStudyFilePage({
      params: Promise.resolve({ id: C, fileId: F }),
      searchParams: Promise.resolve(searchParams),
    }),
  )
  return screen
    .getAllByRole("listitem")
    .filter((l) => l.className.split(" ").includes("bg-accent/15"))
    .map((l) => l.querySelector("span:last-child")!.textContent)
}

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn()
})

describe("the page of a video or a Loom", () => {
  it("marks the stretch that its source link names", async () => {
    const passage = { courseId: C, fileId: F, fileName: "Talk", page: null, pictureOf: null }
    const { href } = toSource({ ...passage, seconds: 250.6, until: 338.25 })
    const url = new URL(href!, "https://site.example")
    expect(url.pathname).toBe(`/admin/study/courses/${C}/files/${F}`)
    expect(await open(Object.fromEntries(url.searchParams))).toEqual(["First.", "Last."])
  })

  it.each([{ t: "260" }, { t: "260", to: "" }, { t: "260", to: "soon" }, { t: "260", to: "-5" }])(
    "marks one line when the link has no end that can be read: %o",
    async (query) => {
      expect(await open(query as Record<string, string>)).toEqual(["First."])
    },
  )

  it("marks nothing without a time, even with an end", async () => {
    expect(await open({ to: "338.25" })).toEqual([])
  })
})
