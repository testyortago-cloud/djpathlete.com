// @vitest-environment node
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { resetStudyRoute, expectGuards, req, params, auditFor, BIZ, COURSE, ID } from "@/__tests__/helpers/study-route"

const getFileMock = vi.fn()
const claimMock = vi.fn()
const updateMock = vi.fn()
const enqueueMock = vi.fn()
const clearMock = vi.fn()
const saveMock = vi.fn()

vi.mock("@/lib/auth", async () => (await import("@/__tests__/helpers/study-route")).authModule())
vi.mock("@/lib/permissions/guard", async () => (await import("@/__tests__/helpers/study-route")).guardModule())
vi.mock("@/lib/audit/record", async () => (await import("@/__tests__/helpers/study-route")).recordModule())
vi.mock("@/lib/tenancy/resolve", async () => (await import("@/__tests__/helpers/study-route")).tenantModule())
vi.mock("@/lib/db/study-files", async (orig) => ({
  STUDY_READABLE_FROM: (await orig<typeof import("@/lib/db/study-files")>()).STUDY_READABLE_FROM,
  getStudyFile: (...a: unknown[]) => getFileMock(...a),
  claimStudyFilesForProcessing: (...a: unknown[]) => claimMock(...a),
  updateStudyFile: (...a: unknown[]) => updateMock(...a),
}))
vi.mock("@/lib/db/study-chunks", () => ({
  clearStudyChunksForFile: (_db: unknown, ...a: unknown[]) => clearMock(...a),
}))
vi.mock("@/lib/supabase", () => ({ createServiceRoleClient: () => ({}) }))
vi.mock("@/lib/ai-task-queue", () => ({ enqueueStudyFileTask: (...a: unknown[]) => enqueueMock(...a) }))
vi.mock("@/lib/firebase-admin", () => ({
  getAdminStorage: () => ({
    bucket: () => ({ file: (p: string) => ({ save: (...a: unknown[]) => saveMock(p, ...a) }) }),
  }),
}))

import { PUT } from "@/app/api/admin/study/files/[id]/transcript/route"

const PROD_URL = "https://epzuvzkokzqtzomeyoha.supabase.co"
const OTHER_BIZ = "33333333-3333-3333-3333-333333333333"
const TEXT = "0:00\nA made-up first line.\n0:05 A made-up second line."
const loom = (extra: Record<string, unknown> = {}) => ({
  id: ID,
  business_id: BIZ,
  course_id: COURSE,
  kind: "loom",
  status: "uploaded",
  source_url: "https://www.loom.com/share/abc123",
  ...extra,
})

const put = (body: unknown = { text: TEXT }, id = ID) =>
  PUT(req("PUT", `/files/${id}/transcript`, body) as never, params({ id }))
const errorOf = async (res: Response) => (await res.json()).error

let savedUrl: string | undefined
beforeEach(() => {
  resetStudyRoute()
  savedUrl = process.env.NEXT_PUBLIC_SUPABASE_URL
  process.env.NEXT_PUBLIC_SUPABASE_URL = PROD_URL
  getFileMock.mockResolvedValue(loom())
  claimMock.mockImplementation(async (_b: string, ids: string[]) => ids)
  enqueueMock.mockResolvedValue(undefined)
  saveMock.mockResolvedValue(undefined)
  updateMock.mockResolvedValue({})
  vi.spyOn(console, "log").mockImplementation(() => {})
  vi.spyOn(console, "error").mockImplementation(() => {})
})
afterEach(() => {
  process.env.NEXT_PUBLIC_SUPABASE_URL = savedUrl
})

describe("PUT /files/[id]/transcript", () => {
  expectGuards(() => put(), [getFileMock, claimMock, saveMock, enqueueMock])

  it("404s another business's file (read by id AND business), saving nothing", async () => {
    getFileMock.mockImplementation(async (biz: string) => (biz === OTHER_BIZ ? loom({ business_id: OTHER_BIZ }) : null))
    const res = await put()
    expect(res.status).toBe(404)
    expect(getFileMock).toHaveBeenCalledWith(BIZ, ID)
    expect(saveMock).not.toHaveBeenCalled()
    expect(claimMock).not.toHaveBeenCalled()
  })

  it("404s a malformed id without a query", async () => {
    expect((await put(undefined, "nope")).status).toBe(404)
    expect(getFileMock).not.toHaveBeenCalled()
  })

  it("400s a file that is not a Loom", async () => {
    getFileMock.mockResolvedValue(loom({ kind: "pdf" }))
    const res = await put()
    expect(res.status).toBe(400)
    expect(await errorOf(res)).toBe("Only a Loom link takes a pasted transcript.")
    expect(saveMock).not.toHaveBeenCalled()
  })

  it.each([[{}], [{ text: "" }], [{ text: "   \n  " }], [null]])("400s an empty body %o", async (body) => {
    const res = await put(body)
    expect(res.status).toBe(400)
    expect(saveMock).not.toHaveBeenCalled()
    expect(claimMock).not.toHaveBeenCalled()
  })

  it("400s a transcript over 200,000 characters, with the plain message; exactly 200,000 is fine", async () => {
    const over = await put({ text: "a".repeat(200_001) })
    expect(over.status).toBe(400)
    expect(await errorOf(over)).toBe("That's too long for one Loom. Paste one video's transcript at a time.")
    expect(saveMock).not.toHaveBeenCalled()
    expect((await put({ text: "a".repeat(200_000) })).status).toBe(200)
  })

  it("200: saves the trimmed text at the path built from the row, claims, enqueues and audits", async () => {
    const res = await put({ text: `\n  ${TEXT}  \n` })
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ status: "processing" })
    expect(saveMock).toHaveBeenCalledWith(`study/${BIZ}/${COURSE}/${ID}/transcript.txt`, TEXT, {
      contentType: "text/plain; charset=utf-8",
      resumable: false,
    })
    expect(claimMock).toHaveBeenCalledWith(BIZ, [ID], ["uploaded", "failed", "unreadable", "ready"])
    // Claim, save, queue: in that order.
    const order = [claimMock, saveMock, enqueueMock].map((m) => m.mock.invocationCallOrder[0])
    expect(order).toEqual([...order].sort((a, b) => a - b))
    expect(enqueueMock).toHaveBeenCalledWith(BIZ, ID)
    expect(auditFor("study.loom_transcript_saved")).toMatchObject({
      outcome: "success",
      target: { type: "study_file", id: ID },
    })
  })

  it("409s when the claim is refused (being read, or another paste got there first), writing nothing to Storage", async () => {
    claimMock.mockResolvedValue([])
    expect((await put()).status).toBe(409)
    expect(saveMock).not.toHaveBeenCalled()
    expect(updateMock).not.toHaveBeenCalled()
    expect(clearMock).not.toHaveBeenCalled()
    expect(enqueueMock).not.toHaveBeenCalled()
  })

  it("502s when the read could not be queued", async () => {
    enqueueMock.mockRejectedValue(new Error("queue down"))
    const res = await put()
    expect(res.status).toBe(502)
    expect(await errorOf(res)).toBe("We couldn't start reading this file. Press Try again.")
  })

  it("a ready Loom whose new paste cannot be queued ends failed, with its old passages cleared", async () => {
    getFileMock.mockResolvedValue(loom({ status: "ready" }))
    enqueueMock.mockRejectedValue(new Error("queue down"))
    expect((await put()).status).toBe(502)
    expect(clearMock.mock.calls).toEqual([[BIZ, ID]])
    expect(updateMock).toHaveBeenCalledWith(BIZ, ID, {
      status: "failed",
      status_reason: "We couldn't start reading this file. Press Try again.",
    })
  })

  it("a save that fails after the claim ends the file failed with a plain reason, and queues nothing", async () => {
    saveMock.mockRejectedValue(new Error("storage down"))
    const res = await put()
    const reason = "We couldn't save the transcript. Paste it again."
    expect(res.status).toBe(502)
    expect(await errorOf(res)).toBe(reason)
    expect(updateMock).toHaveBeenCalledWith(BIZ, ID, { status: "failed", status_reason: reason })
    expect(clearMock.mock.calls).toEqual([[BIZ, ID]])
    expect(enqueueMock).not.toHaveBeenCalled()
  })

  it("is still marked failed when its passages cannot be cleared", async () => {
    clearMock.mockRejectedValue(new Error("db down"))
    enqueueMock.mockRejectedValue(new Error("queue down"))
    expect((await put()).status).toBe(502)
    expect(updateMock).toHaveBeenCalledTimes(1)
  })
})
