// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest"
import {
  resetStudyRoute, expectGuards, req, params, auditFor,
  authMock, BIZ, USER_ID, STAFF_STUDY,
} from "@/__tests__/helpers/study-route"

const listMock = vi.fn()
const createMock = vi.fn()

vi.mock("@/lib/auth", async () => (await import("@/__tests__/helpers/study-route")).authModule())
vi.mock("@/lib/permissions/guard", async () => (await import("@/__tests__/helpers/study-route")).guardModule())
vi.mock("@/lib/audit/record", async () => (await import("@/__tests__/helpers/study-route")).recordModule())
vi.mock("@/lib/tenancy/resolve", async () => (await import("@/__tests__/helpers/study-route")).tenantModule())
const OWN_AREA = vi.hoisted(() => ({ code: "own-0a1b2c3d", label: "Calf and shin" }) as const)
vi.mock("@/lib/db/study-areas", async () => {
  const { STUDY_BODY_AREAS } = await import("@/lib/study/body-areas")
  return { listStudyAreas: async (b: string) => (b === BIZ ? [...STUDY_BODY_AREAS, OWN_AREA] : []) }
})
vi.mock("@/lib/db/study-courses", () => ({
  listStudyCourses: (...a: unknown[]) => listMock(...a),
  createStudyCourse: (...a: unknown[]) => createMock(...a),
}))

import { GET, POST } from "@/app/api/admin/study/courses/route"


const VALID = { title: "Shoulder rehab", body_areas: ["shoulder"] }

beforeEach(() => {
  resetStudyRoute()
  listMock.mockResolvedValue([{ id: "c1", title: "Shoulder rehab" }])
  createMock.mockResolvedValue({ id: "c1", title: "Shoulder rehab" })
})

describe("GET /api/admin/study/courses", () => {
  expectGuards(() => GET(req("GET", "/courses") as never), [listMock])

  it("lists the resolved business's courses", async () => {
    const res = await GET(req("GET", "/courses") as never)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ courses: [{ id: "c1", title: "Shoulder rehab" }] })
    expect(listMock).toHaveBeenCalledWith(BIZ)
  })

  it("lets a staff member who holds `study` in", async () => {
    authMock.mockResolvedValue(STAFF_STUDY)
    expect((await GET(req("GET", "/courses") as never)).status).toBe(200)
  })
})

describe("POST /api/admin/study/courses", () => {
  expectGuards(() => POST(req("POST", "/courses", VALID) as never, params()), [createMock])

  it("creates with the resolved business id and the caller as creator, 201, and audits", async () => {
    const res = await POST(req("POST", "/courses", VALID) as never, params())
    expect(res.status).toBe(201)
    expect(await res.json()).toEqual({ course: { id: "c1", title: "Shoulder rehab" } })
    expect(createMock).toHaveBeenCalledWith(BIZ, VALID, USER_ID)
    const audit = auditFor("study.course_created")
    expect(audit).toMatchObject({ category: "admin_write", outcome: "success", target: { type: "study_course", id: "c1" } })
  })

  it("takes an area of his own, and refuses one that he deleted", async () => {
    const post = (code: string) => POST(req("POST", "/courses", { ...VALID, body_areas: [code] }) as never, params())
    expect((await post(OWN_AREA.code)).status).toBe(201)
    createMock.mockClear()
    const res = await post("own-ffffffff")
    expect(res.status).toBe(404)
    expect((await res.json()).error).toBe("That body area is not there any more. Refresh the page.")
    expect(createMock).not.toHaveBeenCalled()
  })

  it("400s a blank title with a readable message", async () => {
    const res = await POST(req("POST", "/courses", { ...VALID, title: "  " }) as never, params())
    expect(res.status).toBe(400)
    expect(typeof (await res.json()).error).toBe("string")
    expect(createMock).not.toHaveBeenCalled()
  })

  it("400s a body that is not JSON", async () => {
    const bad = new Request("https://www.darrenjpaul.com/api/admin/study/courses", { method: "POST", body: "nope" })
    expect((await POST(bad as never, params())).status).toBe(400)
  })
})
