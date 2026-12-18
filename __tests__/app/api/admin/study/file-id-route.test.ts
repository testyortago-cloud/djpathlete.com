// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest"
import {
  resetStudyRoute,
  expectGuards,
  req,
  params,
  auditFor,
  BIZ,
  COURSE,
  ID,
  ID2,
} from "@/__tests__/helpers/study-route"

const getMock = vi.fn()
const updateMock = vi.fn()
const deleteMock = vi.fn()
const existsMock = vi.fn()
const metadataMock = vi.fn()
const storageDeleteMock = vi.fn()
const fileMock = vi.fn()
const deleteFilesMock = vi.fn()

vi.mock("@/lib/auth", async () => (await import("@/__tests__/helpers/study-route")).authModule())
vi.mock("@/lib/permissions/guard", async () => (await import("@/__tests__/helpers/study-route")).guardModule())
vi.mock("@/lib/audit/record", async () => (await import("@/__tests__/helpers/study-route")).recordModule())
vi.mock("@/lib/tenancy/resolve", async () => (await import("@/__tests__/helpers/study-route")).tenantModule())
vi.mock("@/lib/db/study-files", () => ({
  getStudyFile: (...a: unknown[]) => getMock(...a),
  updateStudyFile: (...a: unknown[]) => updateMock(...a),
  deleteStudyFile: (...a: unknown[]) => deleteMock(...a),
}))
vi.mock("@/lib/firebase-admin", () => ({
  getAdminStorage: () => ({
    bucket: () => ({
      file: (p: string) => {
        fileMock(p)
        return {
          exists: () => existsMock(p),
          getMetadata: () => metadataMock(p),
          delete: (o: unknown) => storageDeleteMock(p, o),
        }
      },
      deleteFiles: (o: unknown) => deleteFilesMock(o),
    }),
  }),
}))

import { PATCH, DELETE } from "@/app/api/admin/study/files/[id]/route"

const URL = `/files/${ID}`
const idParams = params({ id: ID })
const PATH = `study/${BIZ}/${COURSE}/${ID}-a.pdf`
const FILE = {
  id: ID,
  business_id: BIZ,
  course_id: COURSE,
  module_id: null,
  lesson_id: null,
  status: "uploading",
  storage_path: PATH,
  kind: "pdf",
}
const patch = (body: unknown) => PATCH(req("PATCH", URL, body) as never, idParams)

beforeEach(() => {
  resetStudyRoute()
  getMock.mockResolvedValue({ ...FILE })
  updateMock.mockImplementation(async (_b: string, _i: string, p: object) => ({ ...FILE, ...p }))
  deleteMock.mockResolvedValue(PATH)
  existsMock.mockResolvedValue([true])
  metadataMock.mockResolvedValue([{ size: "4096" }])
  storageDeleteMock.mockResolvedValue(undefined)
  deleteFilesMock.mockResolvedValue(undefined)
})

describe("PATCH /files/[id], guards", () => {
  expectGuards(() => patch({ status: "uploaded" }), [getMock, updateMock, existsMock])
})

describe("PATCH /files/[id], confirm", () => {
  it("404s a file that is not in this business", async () => {
    getMock.mockResolvedValue(null)
    expect((await patch({ status: "uploaded" })).status).toBe(404)
    expect(getMock).toHaveBeenCalledWith(BIZ, ID)
    expect(updateMock).not.toHaveBeenCalled()
  })

  it.each(["uploaded", "processing", "ready", "unreadable", "failed"])(
    "says yes again to a file already %s (the first answer was lost), changing nothing",
    async (status) => {
      getMock.mockResolvedValue({ ...FILE, status })
      const res = await patch({ status: "uploaded" })
      expect(res.status).toBe(200)
      expect((await res.json()).file).toMatchObject({ id: ID, status })
      expect(updateMock).not.toHaveBeenCalled()
      expect(existsMock).not.toHaveBeenCalled()
      expect(auditFor("study.file_uploaded")).toBeUndefined()
    },
  )

  it.each([
    ["pdf", 200 * 1024 ** 2, "This file is over 200 MB. Split it into parts, then add them."],
    ["video", 5 * 1024 ** 3, "This video is over 5 GB. Cut it into parts, then add them."],
  ])("refuses a %s whose real size is over the limit, and removes what was stored", async (kind, limit, error) => {
    getMock.mockResolvedValue({ ...FILE, kind })
    metadataMock.mockResolvedValue([{ size: String(limit + 1) }])
    const res = await patch({ status: "uploaded" })
    expect(res.status).toBe(400)
    expect(await res.json()).toEqual({ error })
    expect(storageDeleteMock).toHaveBeenCalledWith(PATH, { ignoreNotFound: true })
    expect(updateMock).not.toHaveBeenCalled()

    metadataMock.mockResolvedValue([{ size: String(limit) }])
    expect((await patch({ status: "uploaded" })).status).toBe(200)
  })

  it("409s when the object never reached storage", async () => {
    existsMock.mockResolvedValue([false])
    const res = await patch({ status: "uploaded" })
    expect(res.status).toBe(409)
    expect((await res.json()).error).toBe("The upload didn't finish. Try again.")
    expect(updateMock).not.toHaveBeenCalled()
  })

  it("sets status uploaded and size_bytes from the object's metadata, for the resolved business, and audits", async () => {
    const res = await patch({ status: "uploaded" })
    expect(res.status).toBe(200)
    expect(existsMock).toHaveBeenCalledWith(PATH)
    expect(updateMock).toHaveBeenCalledWith(BIZ, ID, { status: "uploaded", size_bytes: 4096 })
    expect((await res.json()).file).toMatchObject({ id: ID, status: "uploaded", size_bytes: 4096 })
    expect(auditFor("study.file_uploaded")).toMatchObject({
      category: "admin_write",
      outcome: "success",
      target: { type: "study_file", id: ID },
    })
  })

  it("409s a row with no storage path (a Loom link is never confirmed)", async () => {
    getMock.mockResolvedValue({ ...FILE, storage_path: null })
    expect((await patch({ status: "uploaded" })).status).toBe(409)
  })

  it("400s any other status", async () => {
    expect((await patch({ status: "ready" })).status).toBe(400)
    expect(updateMock).not.toHaveBeenCalled()
  })
})

describe("PATCH /files/[id], move", () => {
  it("404s a file that is not in this business, moving nothing", async () => {
    getMock.mockResolvedValue(null)
    expect((await patch({ module_id: ID2 })).status).toBe(404)
    expect(updateMock).not.toHaveBeenCalled()
  })

  it("moves for the resolved business and audits file_moved against the course", async () => {
    const res = await patch({ module_id: ID2, lesson_id: null })
    expect(res.status).toBe(200)
    expect(updateMock).toHaveBeenCalledWith(BIZ, ID, { module_id: ID2, lesson_id: null })
    expect(auditFor("study.course_updated")).toMatchObject({
      target: { type: "study_course", id: COURSE },
      metadata: { change: "file_moved" },
    })
    expect(auditFor("study.file_uploaded")).toBeUndefined()
  })

  it("moves out of every module with nulls", async () => {
    expect((await patch({ module_id: null, lesson_id: null })).status).toBe(200)
    expect(updateMock).toHaveBeenCalledWith(BIZ, ID, { module_id: null, lesson_id: null })
  })

  it("404s a module or lesson from another course or business (the DAL's link check), never 500", async () => {
    updateMock.mockRejectedValue(new Error("updateStudyFile failed: module not found"))
    expect((await patch({ module_id: ID2 })).status).toBe(404)
    updateMock.mockRejectedValue(new Error("updateStudyFile failed: lesson not found"))
    expect((await patch({ module_id: ID2, lesson_id: ID })).status).toBe(404)
  })

  it("400s an empty body, a bad id and a body that mixes both shapes", async () => {
    expect((await patch({})).status).toBe(400)
    expect((await patch({ module_id: "nope" })).status).toBe(400)
    expect((await patch({ status: "uploaded", module_id: ID2 })).status).toBe(400)
    expect(updateMock).not.toHaveBeenCalled()
  })
})

describe("DELETE /files/[id]", () => {
  const del = () => DELETE(req("DELETE", URL) as never, idParams)
  expectGuards(del, [getMock, deleteMock, storageDeleteMock])

  it("404s a file that is not in this business, deleting nothing", async () => {
    getMock.mockResolvedValue(null)
    expect((await del()).status).toBe(404)
    expect(deleteMock).not.toHaveBeenCalled()
    expect(storageDeleteMock).not.toHaveBeenCalled()
  })

  it("deletes the row for the resolved business, then the storage object, 204, and audits", async () => {
    const order: string[] = []
    deleteMock.mockImplementation(async () => {
      order.push("row")
      return PATH
    })
    storageDeleteMock.mockImplementation(async (p: string) => {
      order.push(p)
    })
    const res = await del()
    expect(res.status).toBe(204)
    expect(deleteMock).toHaveBeenCalledWith(BIZ, ID)
    expect(order).toEqual(["row", PATH])
    expect(storageDeleteMock).toHaveBeenCalledWith(PATH, { ignoreNotFound: true })
    expect(auditFor("study.file_deleted")).toMatchObject({ outcome: "success", target: { type: "study_file", id: ID } })
  })

  it("also deletes the file's read folder (pages.json, page pictures) by prefix, built from the row", async () => {
    getMock.mockResolvedValue({ ...FILE, business_id: BIZ, course_id: COURSE, id: ID })
    expect((await del()).status).toBe(204)
    expect(deleteFilesMock).toHaveBeenCalledTimes(1)
    expect(deleteFilesMock).toHaveBeenCalledWith({ prefix: `study/${BIZ}/${COURSE}/${ID}/` })
  })

  it("a 404 deletes no folder", async () => {
    getMock.mockResolvedValue(null)
    await del()
    expect(deleteFilesMock).not.toHaveBeenCalled()
  })

  it("still 204s, and logs, when the folder delete fails", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {})
    deleteFilesMock.mockRejectedValue(new Error("bucket down"))
    expect((await del()).status).toBe(204)
    expect(deleteMock).toHaveBeenCalledWith(BIZ, ID)
    expect(err).toHaveBeenCalledWith(
      "[study] could not delete the file's read folder",
      `study/${BIZ}/${COURSE}/${ID}/`,
      expect.any(Error),
    )
    err.mockRestore()
  })

  it("a Loom link has no object to delete", async () => {
    deleteMock.mockResolvedValue(null)
    expect((await del()).status).toBe(204)
    expect(storageDeleteMock).not.toHaveBeenCalled()
  })

  it("still 204s when the storage delete fails", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => {})
    storageDeleteMock.mockRejectedValue(new Error("bucket down"))
    expect((await del()).status).toBe(204)
    expect(err).toHaveBeenCalled()
    err.mockRestore()
  })
})
