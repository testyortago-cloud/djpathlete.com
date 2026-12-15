// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest"
import { resetStudyRoute, expectGuards, req, params, auditFor, BIZ, ID, ID2, COURSE } from "@/__tests__/helpers/study-route"

const getModuleMock = vi.fn()
const createMock = vi.fn()
const reorderMock = vi.fn()

vi.mock("@/lib/auth", async () => (await import("@/__tests__/helpers/study-route")).authModule())
vi.mock("@/lib/permissions/guard", async () => (await import("@/__tests__/helpers/study-route")).guardModule())
vi.mock("@/lib/audit/record", async () => (await import("@/__tests__/helpers/study-route")).recordModule())
vi.mock("@/lib/tenancy/resolve", async () => (await import("@/__tests__/helpers/study-route")).tenantModule())
vi.mock("@/lib/db/study-modules", () => ({ getStudyModule: (...a: unknown[]) => getModuleMock(...a) }))
vi.mock("@/lib/db/study-lessons", () => ({
  createStudyLesson: (...a: unknown[]) => createMock(...a),
  reorderStudyLessons: (...a: unknown[]) => reorderMock(...a),
}))

import { POST, PUT } from "@/app/api/admin/study/modules/[id]/lessons/route"

const URL = `/modules/${ID}/lessons`
const idParams = params({ id: ID })

beforeEach(() => {
  resetStudyRoute()
  getModuleMock.mockResolvedValue({ id: ID, course_id: COURSE })
  createMock.mockResolvedValue({ id: "l1", title: "Intro" })
  reorderMock.mockResolvedValue(undefined)
})

describe("POST /modules/[id]/lessons", () => {
  expectGuards(() => POST(req("POST", URL, { title: "Intro" }) as never, idParams), [getModuleMock, createMock])

  it("404s a module that is not in this business, creating nothing", async () => {
    getModuleMock.mockResolvedValue(null)
    expect((await POST(req("POST", URL, { title: "Intro" }) as never, idParams)).status).toBe(404)
    expect(getModuleMock).toHaveBeenCalledWith(BIZ, ID)
    expect(createMock).not.toHaveBeenCalled()
  })

  it("404s when the DAL says the module was not found, never 500", async () => {
    createMock.mockRejectedValue(new Error("createStudyLesson failed: module not found"))
    expect((await POST(req("POST", URL, { title: "Intro" }) as never, idParams)).status).toBe(404)
  })

  it("creates under the resolved business and the URL's module, 201, audits lesson_created", async () => {
    const res = await POST(req("POST", URL, { title: "Intro" }) as never, idParams)
    expect(res.status).toBe(201)
    expect(await res.json()).toEqual({ lesson: { id: "l1", title: "Intro" } })
    expect(createMock).toHaveBeenCalledWith(BIZ, { module_id: ID, title: "Intro" })
    expect(auditFor("study.course_updated")).toMatchObject({
      target: { type: "study_module", id: ID },
      metadata: { change: "lesson_created" },
    })
  })

  it("400s a blank title", async () => {
    expect((await POST(req("POST", URL, { title: "" }) as never, idParams)).status).toBe(400)
  })
})

describe("PUT /modules/[id]/lessons", () => {
  expectGuards(() => PUT(req("PUT", URL, { ids: [ID2] }) as never, idParams), [getModuleMock, reorderMock])

  it("404s a module that is not in this business, reordering nothing", async () => {
    getModuleMock.mockResolvedValue(null)
    expect((await PUT(req("PUT", URL, { ids: [ID2] }) as never, idParams)).status).toBe(404)
    expect(reorderMock).not.toHaveBeenCalled()
  })

  it("reorders for the resolved business and module, 204, audits lessons_reordered", async () => {
    const res = await PUT(req("PUT", URL, { ids: [ID2, ID] }) as never, idParams)
    expect(res.status).toBe(204)
    expect(reorderMock).toHaveBeenCalledWith(BIZ, ID, [ID2, ID])
    expect(auditFor("study.course_updated")).toMatchObject({ metadata: { change: "lessons_reordered" } })
  })

  it("400s an empty list", async () => {
    expect((await PUT(req("PUT", URL, { ids: [] }) as never, idParams)).status).toBe(400)
  })
})
