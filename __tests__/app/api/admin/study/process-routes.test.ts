// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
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

const getFileMock = vi.fn()
const listFilesMock = vi.fn()
const claimMock = vi.fn()
const updateMock = vi.fn()
const getCourseMock = vi.fn()
const enqueueMock = vi.fn()
const clearMock = vi.fn()

vi.mock("@/lib/auth", async () => (await import("@/__tests__/helpers/study-route")).authModule())
vi.mock("@/lib/permissions/guard", async () => (await import("@/__tests__/helpers/study-route")).guardModule())
vi.mock("@/lib/audit/record", async () => (await import("@/__tests__/helpers/study-route")).recordModule())
vi.mock("@/lib/tenancy/resolve", async () => (await import("@/__tests__/helpers/study-route")).tenantModule())
vi.mock("@/lib/db/study-files", async (orig) => ({
  STUDY_READABLE_FROM: (await orig<typeof import("@/lib/db/study-files")>()).STUDY_READABLE_FROM,
  getStudyFile: (...a: unknown[]) => getFileMock(...a),
  listStudyFiles: (...a: unknown[]) => listFilesMock(...a),
  claimStudyFilesForProcessing: (...a: unknown[]) => claimMock(...a),
  updateStudyFile: (...a: unknown[]) => updateMock(...a),
}))
vi.mock("@/lib/db/study-courses", () => ({ getStudyCourse: (...a: unknown[]) => getCourseMock(...a) }))
vi.mock("@/lib/db/study-chunks", () => ({
  clearStudyChunksForFile: (_db: unknown, ...a: unknown[]) => clearMock(...a),
}))
vi.mock("@/lib/supabase", () => ({ createServiceRoleClient: () => ({}) }))
vi.mock("@/lib/ai-task-queue", () => ({ enqueueStudyFileTask: (...a: unknown[]) => enqueueMock(...a) }))

import { POST as processFile } from "@/app/api/admin/study/files/[id]/process/route"
import { POST as processCourse } from "@/app/api/admin/study/courses/[id]/process/route"

const PROD_URL = "https://epzuvzkokzqtzomeyoha.supabase.co"
const DEV_URL = "https://anjvztjiokcgiyhobknq.supabase.co"
const START_FAILED = "We couldn't start reading this file. Press Try again."
const file = (extra: Record<string, unknown> = {}) => ({
  id: ID,
  course_id: COURSE,
  kind: "pdf",
  status: "uploaded",
  ...extra,
})

const postFile = (id = ID) => processFile(req("POST", `/files/${id}/process`) as never, params({ id }))
const postCourse = (id = COURSE) => processCourse(req("POST", `/courses/${id}/process`) as never, params({ id }))
const errorOf = async (res: Response) => (await res.json()).error

let savedUrl: string | undefined
beforeEach(() => {
  resetStudyRoute()
  savedUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  process.env.NEXT_PUBLIC_SUPABASE_URL = PROD_URL
  getFileMock.mockResolvedValue(file())
  claimMock.mockImplementation(async (_b: string, ids: string[]) => ids)
  updateMock.mockResolvedValue({})
  enqueueMock.mockResolvedValue(undefined)
  getCourseMock.mockResolvedValue({ id: COURSE })
  vi.spyOn(console, "log").mockImplementation(() => {})
  vi.spyOn(console, "error").mockImplementation(() => {})
})
afterEach(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = savedUrl
})

describe("POST /files/[id]/process", () => {
  expectGuards(() => postFile(), [getFileMock, claimMock, enqueueMock])

  it("404s a malformed id without a query", async () => {
    expect((await postFile("nope")).status).toBe(404)
    expect(getFileMock).not.toHaveBeenCalled()
  })

  it("404s a file not in this business", async () => {
    getFileMock.mockResolvedValue(null)
    expect((await postFile()).status).toBe(404)
    expect(getFileMock).toHaveBeenCalledWith(BIZ, ID)
    expect(claimMock).not.toHaveBeenCalled()
  })

  it.each([
    [{ status: "processing" }, "This file is already being read. Wait until it is done."],
    [{ status: "uploading" }, "This file isn't uploaded yet."],
    [{ status: "ready" }, "This file has already been read. Refresh the page to open it."],
    [{ kind: "loom" }, "Paste the transcript first."],
  ])("409s %o with a plain reason, claiming nothing", async (extra, message) => {
    getFileMock.mockResolvedValue(file(extra))
    const res = await postFile()
    expect(res.status).toBe(409)
    expect(await errorOf(res)).toBe(message)
    expect(claimMock).not.toHaveBeenCalled()
    expect(enqueueMock).not.toHaveBeenCalled()
  })

  it.each(["failed", "unreadable"])("Try again on a %s Loom re-reads its saved transcript", async (status) => {
    getFileMock.mockResolvedValue(file({ kind: "loom", status }))
    expect((await postFile()).status).toBe(200)
    expect(claimMock).toHaveBeenCalledWith(BIZ, [ID])
    expect(enqueueMock).toHaveBeenCalledWith(BIZ, ID)
  })

  it.each(["uploaded", "failed", "unreadable"])("claims and enqueues a %s file, 200, and audits", async (status) => {
    getFileMock.mockResolvedValue(file({ status }))
    const res = await postFile()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ status: "processing" })
    expect(claimMock).toHaveBeenCalledWith(BIZ, [ID])
    expect(enqueueMock).toHaveBeenCalledWith(BIZ, ID)
    expect(auditFor("study.file_processing_started")).toMatchObject({
      outcome: "success",
      target: { type: "study_file", id: ID },
    })
  })

  it("409s when another click claimed it first, enqueueing nothing", async () => {
    claimMock.mockResolvedValue([])
    const res = await postFile()
    expect(res.status).toBe(409)
    expect(await errorOf(res)).toBe("This file is already being read. Wait until it is done.")
    expect(enqueueMock).not.toHaveBeenCalled()
  })

  it("on the dev clone, claims but does not enqueue (the local runner reads it)", async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = DEV_URL
    const res = await postFile()
    expect(res.status).toBe(200)
    expect(claimMock).toHaveBeenCalledWith(BIZ, [ID])
    expect(enqueueMock).not.toHaveBeenCalled()
    expect(console.log).toHaveBeenCalledWith(expect.stringContaining("study:process-local"))
  })

  it("a failed enqueue sets the file back to failed with a plain reason and answers 502", async () => {
    enqueueMock.mockRejectedValue(new Error("queue does not exist"))
    const res = await postFile()
    expect(res.status).toBe(502)
    expect(await errorOf(res)).toBe(START_FAILED)
    expect(updateMock).toHaveBeenCalledWith(BIZ, ID, { status: "failed", status_reason: START_FAILED })
  })
})

describe("POST /courses/[id]/process", () => {
  expectGuards(() => postCourse(), [getCourseMock, listFilesMock, claimMock, enqueueMock])

  const F3 = "00000000-0000-0000-0000-0000000000a3"
  const F4 = "00000000-0000-0000-0000-0000000000a4"
  const F5 = "00000000-0000-0000-0000-0000000000a5"
  const F6 = "00000000-0000-0000-0000-0000000000a6"
  beforeEach(() => {
    listFilesMock.mockResolvedValue([
      file({ id: ID, status: "uploaded" }),
      file({ id: ID2, status: "failed" }),
      file({ id: F3, status: "ready" }),
      file({ id: F4, kind: "loom", status: "uploaded" }),
      file({ id: F5, status: "processing" }),
    ])
  })

  it("404s a malformed id and a course not in this business", async () => {
    expect((await postCourse("nope")).status).toBe(404)
    expect(getCourseMock).not.toHaveBeenCalled()
    getCourseMock.mockResolvedValue(null)
    expect((await postCourse()).status).toBe(404)
    expect(getCourseMock).toHaveBeenCalledWith(BIZ, COURSE)
    expect(claimMock).not.toHaveBeenCalled()
  })

  it("claims and enqueues only the eligible files (not ready, processing or a Loom with no transcript), answers the count, audits", async () => {
    const res = await postCourse()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ queued: 2, failed: 0 })
    expect(listFilesMock).toHaveBeenCalledWith(BIZ, COURSE)
    expect(claimMock).toHaveBeenCalledWith(BIZ, [ID, ID2], ["uploaded", "failed"])
    expect(enqueueMock.mock.calls).toEqual([
      [BIZ, ID],
      [BIZ, ID2],
    ])
    expect(auditFor("study.file_processing_started")).toMatchObject({
      outcome: "success",
      target: { type: "study_course", id: COURSE },
    })
  })

  it("sends a failed Loom (its transcript is saved) but not one still waiting for a transcript", async () => {
    listFilesMock.mockResolvedValue([
      file({ id: F4, kind: "loom", status: "uploaded" }),
      file({ id: F6, kind: "loom", status: "failed" }),
    ])
    expect(await (await postCourse()).json()).toEqual({ queued: 1, failed: 0 })
    expect(claimMock).toHaveBeenCalledWith(BIZ, [F6], ["uploaded", "failed"])
  })

  it("never sends an unreadable file: it would pay for the same answer again; only its own Try again does", async () => {
    listFilesMock.mockResolvedValue([
      file({ id: ID, status: "uploaded" }),
      file({ id: ID2, status: "failed" }),
      file({ id: F3, status: "unreadable" }),
      file({ id: F6, kind: "loom", status: "unreadable" }),
    ])
    expect(await (await postCourse()).json()).toEqual({ queued: 2, failed: 0 })
    // Claimed only from waiting or failed, so a file that turned unreadable since the list is not claimed either.
    expect(claimMock).toHaveBeenCalledWith(BIZ, [ID, ID2], ["uploaded", "failed"])
    expect(enqueueMock.mock.calls).toEqual([
      [BIZ, ID],
      [BIZ, ID2],
    ])
  })

  it("a course whose only unread file is unreadable has nothing for Read files", async () => {
    listFilesMock.mockResolvedValue([file({ id: F3, status: "unreadable" }), file({ id: ID, status: "ready" })])
    expect(await (await postCourse()).json()).toEqual({ queued: 0, failed: 0 })
    expect(claimMock).not.toHaveBeenCalled()
  })

  it("enqueues only what the claim actually moved", async () => {
    claimMock.mockResolvedValue([ID2])
    expect(await (await postCourse()).json()).toEqual({ queued: 1, failed: 0 })
    expect(enqueueMock.mock.calls).toEqual([[BIZ, ID2]])
  })

  it("on the dev clone, claims but does not enqueue", async () => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = DEV_URL
    expect(await (await postCourse()).json()).toEqual({ queued: 2, failed: 0 })
    expect(enqueueMock).not.toHaveBeenCalled()
  })

  it("a file that cannot be enqueued goes back to failed; the rest still go", async () => {
    enqueueMock.mockImplementation(async (_b: string, id: string) => {
      if (id === ID) throw new Error("boom")
    })
    const res = await postCourse()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ queued: 1, failed: 1 })
    expect(updateMock).toHaveBeenCalledWith(BIZ, ID, { status: "failed", status_reason: START_FAILED })
    expect(updateMock).toHaveBeenCalledTimes(1)
    // Only the file that failed loses its passages.
    expect(clearMock.mock.calls).toEqual([[BIZ, ID]])
  })

  it("502s when nothing could be enqueued", async () => {
    enqueueMock.mockRejectedValue(new Error("boom"))
    const res = await postCourse()
    expect(res.status).toBe(502)
    expect(await errorOf(res)).toBe(START_FAILED)
    expect(updateMock).toHaveBeenCalledTimes(2)
  })

  it("a course with nothing to read answers 0 without a claim", async () => {
    listFilesMock.mockResolvedValue([file({ status: "ready" })])
    expect(await (await postCourse()).json()).toEqual({ queued: 0, failed: 0 })
    expect(claimMock).not.toHaveBeenCalled()
  })

  it("a failed status reset does not stop the files after it from being enqueued", async () => {
    enqueueMock.mockImplementation(async (_b: string, id: string) => {
      if (id === ID) throw new Error("boom")
    })
    updateMock.mockRejectedValue(new Error("db down"))
    const res = await postCourse()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ queued: 1, failed: 1 })
    expect(enqueueMock.mock.calls).toEqual([
      [BIZ, ID],
      [BIZ, ID2],
    ])
  })
})
