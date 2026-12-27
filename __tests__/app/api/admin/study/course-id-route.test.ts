// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest"
import { resetStudyRoute, expectGuards, req, params, auditFor, BIZ, ID } from "@/__tests__/helpers/study-route"

const getMock = vi.fn()
const updateMock = vi.fn()
const deleteMock = vi.fn()
const listModulesMock = vi.fn()
const listLessonsMock = vi.fn()
const listFilesMock = vi.fn()
const storageDeleteMock = vi.fn()
const fileMock = vi.fn()
const deleteFilesMock = vi.fn()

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
  getStudyCourse: (...a: unknown[]) => getMock(...a),
  updateStudyCourse: (...a: unknown[]) => updateMock(...a),
  deleteStudyCourse: (...a: unknown[]) => deleteMock(...a),
}))
vi.mock("@/lib/db/study-modules", () => ({ listStudyModules: (...a: unknown[]) => listModulesMock(...a) }))
vi.mock("@/lib/db/study-lessons", () => ({ listStudyLessonsForCourse: (...a: unknown[]) => listLessonsMock(...a) }))
vi.mock("@/lib/db/study-files", () => ({ listStudyFiles: (...a: unknown[]) => listFilesMock(...a) }))
vi.mock("@/lib/firebase-admin", () => ({
  getAdminStorage: () => ({
    bucket: () => ({
      file: (p: string) => { fileMock(p); return { delete: (o: unknown) => storageDeleteMock(p, o) } },
      deleteFiles: (o: unknown) => deleteFilesMock(o),
    }),
  }),
}))

import { GET, PATCH, DELETE } from "@/app/api/admin/study/courses/[id]/route"

const URL = `/courses/${ID}`
const idParams = params({ id: ID })

beforeEach(() => {
  resetStudyRoute()
  getMock.mockResolvedValue({ id: ID, business_id: BIZ, title: "Shoulder rehab" })
  deleteFilesMock.mockResolvedValue(undefined)
  updateMock.mockResolvedValue({ id: ID, title: "Renamed" })
  deleteMock.mockResolvedValue(undefined)
  listModulesMock.mockResolvedValue([{ id: "m1" }])
  listLessonsMock.mockResolvedValue([{ id: "l1" }])
  listFilesMock.mockResolvedValue([
    { id: "f1", storage_path: `study/${BIZ}/${ID}/f1-a.pdf` },
    { id: "f2", storage_path: null },
    { id: "f3", storage_path: `study/${BIZ}/${ID}/f3-b.mp4` },
  ])
  storageDeleteMock.mockResolvedValue(undefined)
})

describe("GET /api/admin/study/courses/[id]", () => {
  expectGuards(() => GET(req("GET", URL) as never, idParams), [getMock])

  it("404s a course that is not in this business, and reads nothing else", async () => {
    getMock.mockResolvedValue(null)
    const res = await GET(req("GET", URL) as never, idParams)
    expect(res.status).toBe(404)
    expect(getMock).toHaveBeenCalledWith(BIZ, ID)
    expect(listModulesMock).not.toHaveBeenCalled()
    expect(listFilesMock).not.toHaveBeenCalled()
  })

  it("returns the course with its modules, lessons and files, all read for the resolved business", async () => {
    const res = await GET(req("GET", URL) as never, idParams)
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(Object.keys(body).sort()).toEqual(["course", "files", "lessons", "modules"])
    expect(listModulesMock).toHaveBeenCalledWith(BIZ, ID)
    expect(listLessonsMock).toHaveBeenCalledWith(BIZ, ID)
    expect(listFilesMock).toHaveBeenCalledWith(BIZ, ID)
  })
})

describe("PATCH /api/admin/study/courses/[id]", () => {
  expectGuards(() => PATCH(req("PATCH", URL, { title: "x" }) as never, idParams), [getMock, updateMock])

  it("404s a course that is not in this business, without updating", async () => {
    getMock.mockResolvedValue(null)
    const res = await PATCH(req("PATCH", URL, { title: "x" }) as never, idParams)
    expect(res.status).toBe(404)
    expect(updateMock).not.toHaveBeenCalled()
  })

  it("404s when the update itself finds no row (PGRST116), never 500", async () => {
    updateMock.mockRejectedValue(new Error("updateStudyCourse failed (PGRST116): no rows"))
    expect((await PATCH(req("PATCH", URL, { title: "x" }) as never, idParams)).status).toBe(404)
  })

  it("updates with the resolved business id and audits", async () => {
    const res = await PATCH(req("PATCH", URL, { title: "Renamed", terms_ok: true }) as never, idParams)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ course: { id: ID, title: "Renamed" } })
    expect(updateMock).toHaveBeenCalledWith(BIZ, ID, { title: "Renamed", terms_ok: true })
    expect(auditFor("study.course_updated")).toMatchObject({ outcome: "success", target: { type: "study_course", id: ID } })
  })

  it("takes an area of his own, and refuses one that he deleted", async () => {
    const tag = (code: string) => PATCH(req("PATCH", URL, { body_areas: ["knee", code] }) as never, idParams)
    expect((await tag(OWN_AREA.code)).status).toBe(200)
    expect(updateMock).toHaveBeenCalledWith(BIZ, ID, { body_areas: ["knee", OWN_AREA.code] })
    updateMock.mockClear()
    expect((await tag("own-ffffffff")).status).toBe(404)
    expect(updateMock).not.toHaveBeenCalled()
  })

  it("400s an invalid body", async () => {
    expect((await PATCH(req("PATCH", URL, { body_areas: ["not-an-area"] }) as never, idParams)).status).toBe(400)
    expect(updateMock).not.toHaveBeenCalled()
  })
})

describe("DELETE /api/admin/study/courses/[id]", () => {
  expectGuards(() => DELETE(req("DELETE", URL) as never, idParams), [getMock, deleteMock])

  it("404s a course that is not in this business, deleting nothing", async () => {
    getMock.mockResolvedValue(null)
    const res = await DELETE(req("DELETE", URL) as never, idParams)
    expect(res.status).toBe(404)
    expect(deleteMock).not.toHaveBeenCalled()
    expect(storageDeleteMock).not.toHaveBeenCalled()
  })

  it("deletes the row, then removes exactly the storage objects it collected, and audits", async () => {
    const order: string[] = []
    deleteMock.mockImplementation(async () => { order.push("row") })
    storageDeleteMock.mockImplementation(async (p: string) => { order.push(p) })
    const res = await DELETE(req("DELETE", URL) as never, idParams)
    expect(res.status).toBe(204)
    expect(listFilesMock).toHaveBeenCalledWith(BIZ, ID)
    expect(deleteMock).toHaveBeenCalledWith(BIZ, ID)
    expect(order).toEqual(["row", `study/${BIZ}/${ID}/f1-a.pdf`, `study/${BIZ}/${ID}/f3-b.mp4`])
    expect(storageDeleteMock).toHaveBeenCalledWith(`study/${BIZ}/${ID}/f1-a.pdf`, { ignoreNotFound: true })
    expect(auditFor("study.course_deleted")).toMatchObject({ outcome: "success", target: { type: "study_course", id: ID } })
  })

  it("still answers 204 when a storage delete fails, and logs it", async () => {
    const warn = vi.spyOn(console, "error").mockImplementation(() => {})
    storageDeleteMock.mockRejectedValue(new Error("bucket down"))
    const res = await DELETE(req("DELETE", URL) as never, idParams)
    expect(res.status).toBe(204)
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })

  it("does not touch storage when the row delete fails", async () => {
    deleteMock.mockRejectedValue(new Error("db down"))
    await expect(DELETE(req("DELETE", URL) as never, idParams)).rejects.toThrow()
    expect(storageDeleteMock).not.toHaveBeenCalled()
    expect(deleteFilesMock).not.toHaveBeenCalled()
  })

  it("removes the course's whole folder (originals and every file's read folder) by prefix, built from the row", async () => {
    const order: string[] = []
    deleteMock.mockImplementation(async () => { order.push("row") })
    deleteFilesMock.mockImplementation(async () => { order.push("folder") })
    expect((await DELETE(req("DELETE", URL) as never, idParams)).status).toBe(204)
    expect(deleteFilesMock).toHaveBeenCalledTimes(1)
    expect(deleteFilesMock).toHaveBeenCalledWith({ prefix: `study/${BIZ}/${ID}/` })
    expect(order).toEqual(["row", "folder"])
    // The audio and its pieces are in it: FOLDER in functions/src/__tests__/study-generate-audio.test.ts.
    expect(`study/${BIZ}/${ID}/audio/run-1.mp3`.startsWith(deleteFilesMock.mock.calls[0][0].prefix)).toBe(true)
  })

  it("still answers 204, and logs, when the folder delete fails", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {})
    deleteFilesMock.mockRejectedValue(new Error("bucket down"))
    expect((await DELETE(req("DELETE", URL) as never, idParams)).status).toBe(204)
    expect(err).toHaveBeenCalledWith("[study] could not delete the course folder", `study/${BIZ}/${ID}/`, expect.any(Error))
    err.mockRestore()
  })
})
