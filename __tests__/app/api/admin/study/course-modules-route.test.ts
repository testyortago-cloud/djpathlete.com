// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest"
import { resetStudyRoute, expectGuards, req, params, auditFor, BIZ, ID, ID2 } from "@/__tests__/helpers/study-route"

const getCourseMock = vi.fn()
const createMock = vi.fn()
const reorderMock = vi.fn()

vi.mock("@/lib/auth", async () => (await import("@/__tests__/helpers/study-route")).authModule())
vi.mock("@/lib/permissions/guard", async () => (await import("@/__tests__/helpers/study-route")).guardModule())
vi.mock("@/lib/audit/record", async () => (await import("@/__tests__/helpers/study-route")).recordModule())
vi.mock("@/lib/tenancy/resolve", async () => (await import("@/__tests__/helpers/study-route")).tenantModule())
vi.mock("@/lib/db/study-courses", () => ({ getStudyCourse: (...a: unknown[]) => getCourseMock(...a) }))
vi.mock("@/lib/db/study-modules", () => ({
  createStudyModule: (...a: unknown[]) => createMock(...a),
  reorderStudyModules: (...a: unknown[]) => reorderMock(...a),
}))

import { POST, PUT } from "@/app/api/admin/study/courses/[id]/modules/route"

const URL = `/courses/${ID}/modules`
const idParams = params({ id: ID })

beforeEach(() => {
  resetStudyRoute()
  getCourseMock.mockResolvedValue({ id: ID })
  createMock.mockResolvedValue({ id: "m1", title: "Week 1" })
  reorderMock.mockResolvedValue(undefined)
})

describe("POST /courses/[id]/modules", () => {
  expectGuards(() => POST(req("POST", URL, { title: "Week 1" }) as never, idParams), [getCourseMock, createMock])

  it("404s a course that is not in this business, creating nothing", async () => {
    getCourseMock.mockResolvedValue(null)
    expect((await POST(req("POST", URL, { title: "Week 1" }) as never, idParams)).status).toBe(404)
    expect(getCourseMock).toHaveBeenCalledWith(BIZ, ID)
    expect(createMock).not.toHaveBeenCalled()
  })

  it("404s when the DAL says the course was not found, never 500", async () => {
    createMock.mockRejectedValue(new Error("createStudyModule failed: course not found"))
    expect((await POST(req("POST", URL, { title: "Week 1" }) as never, idParams)).status).toBe(404)
  })

  it("creates under the resolved business and the URL's course, 201, audits module_created", async () => {
    const res = await POST(req("POST", URL, { title: "Week 1" }) as never, idParams)
    expect(res.status).toBe(201)
    expect(await res.json()).toEqual({ module: { id: "m1", title: "Week 1" } })
    expect(createMock).toHaveBeenCalledWith(BIZ, { course_id: ID, title: "Week 1" })
    expect(auditFor("study.course_updated")).toMatchObject({
      outcome: "success",
      target: { type: "study_course", id: ID },
      metadata: { change: "module_created" },
    })
  })

  it("400s a blank title", async () => {
    expect((await POST(req("POST", URL, { title: " " }) as never, idParams)).status).toBe(400)
    expect(createMock).not.toHaveBeenCalled()
  })
})

describe("PUT /courses/[id]/modules", () => {
  expectGuards(() => PUT(req("PUT", URL, { ids: [ID2] }) as never, idParams), [getCourseMock, reorderMock])

  it("404s a course that is not in this business, reordering nothing", async () => {
    getCourseMock.mockResolvedValue(null)
    expect((await PUT(req("PUT", URL, { ids: [ID2] }) as never, idParams)).status).toBe(404)
    expect(reorderMock).not.toHaveBeenCalled()
  })

  it("reorders for the resolved business and course, 204, audits modules_reordered", async () => {
    const res = await PUT(req("PUT", URL, { ids: [ID2, ID] }) as never, idParams)
    expect(res.status).toBe(204)
    expect(reorderMock).toHaveBeenCalledWith(BIZ, ID, [ID2, ID])
    expect(auditFor("study.course_updated")).toMatchObject({ metadata: { change: "modules_reordered" } })
  })

  it("400s an empty or non-id list", async () => {
    expect((await PUT(req("PUT", URL, { ids: [] }) as never, idParams)).status).toBe(400)
    expect((await PUT(req("PUT", URL, { ids: ["nope"] }) as never, idParams)).status).toBe(400)
    expect(reorderMock).not.toHaveBeenCalled()
  })
})
