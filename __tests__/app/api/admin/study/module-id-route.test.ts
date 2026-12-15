// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest"
import { resetStudyRoute, expectGuards, req, params, auditFor, BIZ, ID, COURSE } from "@/__tests__/helpers/study-route"

const getMock = vi.fn()
const renameMock = vi.fn()
const deleteMock = vi.fn()

vi.mock("@/lib/auth", async () => (await import("@/__tests__/helpers/study-route")).authModule())
vi.mock("@/lib/permissions/guard", async () => (await import("@/__tests__/helpers/study-route")).guardModule())
vi.mock("@/lib/audit/record", async () => (await import("@/__tests__/helpers/study-route")).recordModule())
vi.mock("@/lib/tenancy/resolve", async () => (await import("@/__tests__/helpers/study-route")).tenantModule())
vi.mock("@/lib/db/study-modules", () => ({
  getStudyModule: (...a: unknown[]) => getMock(...a),
  renameStudyModule: (...a: unknown[]) => renameMock(...a),
  deleteStudyModule: (...a: unknown[]) => deleteMock(...a),
}))

import { PATCH, DELETE } from "@/app/api/admin/study/modules/[id]/route"

const URL = `/modules/${ID}`
const idParams = params({ id: ID })

beforeEach(() => {
  resetStudyRoute()
  getMock.mockResolvedValue({ id: ID, course_id: COURSE, title: "Week 1" })
  renameMock.mockResolvedValue({ id: ID, course_id: COURSE, title: "Week 2" })
  deleteMock.mockResolvedValue(undefined)
})

describe("PATCH /modules/[id]", () => {
  expectGuards(() => PATCH(req("PATCH", URL, { title: "x" }) as never, idParams), [getMock, renameMock])

  it("404s a module that is not in this business, renaming nothing", async () => {
    getMock.mockResolvedValue(null)
    expect((await PATCH(req("PATCH", URL, { title: "x" }) as never, idParams)).status).toBe(404)
    expect(getMock).toHaveBeenCalledWith(BIZ, ID)
    expect(renameMock).not.toHaveBeenCalled()
  })

  it("404s when the rename finds no row (PGRST116)", async () => {
    renameMock.mockRejectedValue(new Error("renameStudyModule failed (PGRST116): no rows"))
    expect((await PATCH(req("PATCH", URL, { title: "x" }) as never, idParams)).status).toBe(404)
  })

  it("renames for the resolved business and audits module_renamed", async () => {
    const res = await PATCH(req("PATCH", URL, { title: "Week 2" }) as never, idParams)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ module: { id: ID, course_id: COURSE, title: "Week 2" } })
    expect(renameMock).toHaveBeenCalledWith(BIZ, ID, "Week 2")
    expect(auditFor("study.course_updated")).toMatchObject({
      target: { type: "study_module", id: ID },
      metadata: { change: "module_renamed" },
    })
  })

  it("400s a blank title", async () => {
    expect((await PATCH(req("PATCH", URL, { title: "" }) as never, idParams)).status).toBe(400)
    expect(renameMock).not.toHaveBeenCalled()
  })
})

describe("DELETE /modules/[id]", () => {
  expectGuards(() => DELETE(req("DELETE", URL) as never, idParams), [getMock, deleteMock])

  it("404s a module that is not in this business, deleting nothing", async () => {
    getMock.mockResolvedValue(null)
    expect((await DELETE(req("DELETE", URL) as never, idParams)).status).toBe(404)
    expect(deleteMock).not.toHaveBeenCalled()
  })

  it("deletes for the resolved business, 204, audits module_deleted", async () => {
    const res = await DELETE(req("DELETE", URL) as never, idParams)
    expect(res.status).toBe(204)
    expect(deleteMock).toHaveBeenCalledWith(BIZ, ID)
    expect(auditFor("study.course_updated")).toMatchObject({
      target: { type: "study_module", id: ID },
      metadata: { change: "module_deleted" },
    })
  })
})
