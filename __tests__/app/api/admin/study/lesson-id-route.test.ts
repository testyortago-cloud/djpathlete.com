// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest"
import { resetStudyRoute, expectGuards, req, params, auditFor, BIZ, ID } from "@/__tests__/helpers/study-route"

const getLessonMock = vi.fn()
const renameMock = vi.fn()
const deleteMock = vi.fn()

vi.mock("@/lib/auth", async () => (await import("@/__tests__/helpers/study-route")).authModule())
vi.mock("@/lib/permissions/guard", async () => (await import("@/__tests__/helpers/study-route")).guardModule())
vi.mock("@/lib/audit/record", async () => (await import("@/__tests__/helpers/study-route")).recordModule())
vi.mock("@/lib/tenancy/resolve", async () => (await import("@/__tests__/helpers/study-route")).tenantModule())
vi.mock("@/lib/db/study-lessons", () => ({
  getStudyLesson: (...a: unknown[]) => getLessonMock(...a),
  renameStudyLesson: (...a: unknown[]) => renameMock(...a),
  deleteStudyLesson: (...a: unknown[]) => deleteMock(...a),
}))

import { PATCH, DELETE } from "@/app/api/admin/study/lessons/[id]/route"

const URL = `/lessons/${ID}`
const idParams = params({ id: ID })
const MOD = "00000000-0000-0000-0000-0000000000b9"

beforeEach(() => {
  resetStudyRoute()
  getLessonMock.mockResolvedValue({ id: ID, module_id: MOD, title: "Intro" })
  renameMock.mockResolvedValue({ id: ID, module_id: MOD, title: "Renamed" })
  deleteMock.mockResolvedValue(undefined)
})

describe("PATCH /lessons/[id]", () => {
  expectGuards(() => PATCH(req("PATCH", URL, { title: "x" }) as never, idParams), [getLessonMock, renameMock])

  it("404s a lesson that is not in this business, renaming nothing", async () => {
    getLessonMock.mockResolvedValue(null)
    expect((await PATCH(req("PATCH", URL, { title: "x" }) as never, idParams)).status).toBe(404)
    expect(getLessonMock).toHaveBeenCalledWith(BIZ, ID)
    expect(renameMock).not.toHaveBeenCalled()
  })

  it("404s when the rename finds no row (PGRST116)", async () => {
    renameMock.mockRejectedValue(new Error("renameStudyLesson failed (PGRST116): no rows"))
    expect((await PATCH(req("PATCH", URL, { title: "x" }) as never, idParams)).status).toBe(404)
  })

  it("renames for the resolved business and audits lesson_renamed", async () => {
    const res = await PATCH(req("PATCH", URL, { title: "Renamed" }) as never, idParams)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ lesson: { id: ID, module_id: MOD, title: "Renamed" } })
    expect(renameMock).toHaveBeenCalledWith(BIZ, ID, "Renamed")
    expect(auditFor("study.course_updated")).toMatchObject({
      target: { type: "study_lesson", id: ID },
      metadata: { change: "lesson_renamed" },
    })
  })

  it("400s a blank title", async () => {
    expect((await PATCH(req("PATCH", URL, { title: "" }) as never, idParams)).status).toBe(400)
  })
})

describe("DELETE /lessons/[id]", () => {
  expectGuards(() => DELETE(req("DELETE", URL) as never, idParams), [getLessonMock, deleteMock])

  it("404s a lesson that is not in this business, deleting nothing", async () => {
    getLessonMock.mockResolvedValue(null)
    expect((await DELETE(req("DELETE", URL) as never, idParams)).status).toBe(404)
    expect(deleteMock).not.toHaveBeenCalled()
  })

  it("deletes for the resolved business, 204, audits lesson_deleted", async () => {
    const res = await DELETE(req("DELETE", URL) as never, idParams)
    expect(res.status).toBe(204)
    expect(deleteMock).toHaveBeenCalledWith(BIZ, ID)
    expect(auditFor("study.course_updated")).toMatchObject({ metadata: { change: "lesson_deleted" } })
  })
})
