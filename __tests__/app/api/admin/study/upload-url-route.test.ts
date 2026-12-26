// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest"
import {
  resetStudyRoute,
  expectGuards,
  req,
  auditFor,
  recordAuditMock,
  BIZ,
  COURSE,
  ID,
  ID2,
} from "@/__tests__/helpers/study-route"

const createFileMock = vi.fn()
const signedUrlMock = vi.fn()
const fileMock = vi.fn()
const resumableMock = vi.fn()
const deleteFileMock = vi.fn()
const courseMock = vi.fn()
const updateCourseMock = vi.fn()
/** Loom's oEmbed endpoint. Unreachable unless a test says otherwise, so no test touches the network. */
const fetchMock = vi.fn()
vi.stubGlobal("fetch", (...a: unknown[]) => fetchMock(...a))
const loomAnswers = (body: unknown, status = 200) =>
  fetchMock.mockResolvedValue(new Response(JSON.stringify(body), { status }))

vi.mock("@/lib/auth", async () => (await import("@/__tests__/helpers/study-route")).authModule())
vi.mock("@/lib/permissions/guard", async () => (await import("@/__tests__/helpers/study-route")).guardModule())
vi.mock("@/lib/audit/record", async () => (await import("@/__tests__/helpers/study-route")).recordModule())
vi.mock("@/lib/tenancy/resolve", async () => (await import("@/__tests__/helpers/study-route")).tenantModule())
vi.mock("@/lib/db/study-courses", () => ({
  getStudyCourse: (...a: unknown[]) => courseMock(...a),
  updateStudyCourse: (...a: unknown[]) => updateCourseMock(...a),
}))
vi.mock("@/lib/db/study-files", () => ({
  createStudyFile: (...a: unknown[]) => createFileMock(...a),
  deleteStudyFile: (...a: unknown[]) => deleteFileMock(...a),
}))
vi.mock("@/lib/firebase-admin", () => ({
  getAdminStorage: () => ({
    bucket: () => ({
      file: (p: string) => {
        fileMock(p)
        return {
          getSignedUrl: (o: unknown) => signedUrlMock(p, o),
          createResumableUpload: (o: unknown) => resumableMock(p, o),
        }
      },
    }),
  }),
}))

import { POST } from "@/app/api/admin/study/files/upload-url/route"

const FILE_BODY = {
  course_id: COURSE,
  filename: "Shoulder Notes (v2).pdf",
  content_type: "application/pdf",
  size_bytes: 1000,
}
const LOOM_BODY = { course_id: COURSE, kind: "loom", source_url: "https://www.loom.com/share/abc123" }
const post = (body: unknown) => POST(req("POST", "/files/upload-url", body) as never)

beforeEach(() => {
  resetStudyRoute()
  createFileMock.mockImplementation(async (_biz: string, input: Record<string, unknown>) => ({
    id: input.id ?? "f1",
    ...input,
  }))
  signedUrlMock.mockResolvedValue(["https://storage.example/signed"])
  resumableMock.mockResolvedValue(["https://storage.example/session"])
  deleteFileMock.mockResolvedValue(null)
  courseMock.mockResolvedValue({ id: COURSE, terms_ok_at: "2026-12-20T10:00:00Z" })
  updateCourseMock.mockResolvedValue({ id: COURSE })
  fetchMock.mockReset()
  fetchMock.mockRejectedValue(new TypeError("fetch failed"))
})

describe("POST /files/upload-url, guards", () => {
  expectGuards(() => post(FILE_BODY), [createFileMock, signedUrlMock, courseMock, updateCourseMock])
})

// The uploader saves the tick first; without it, nothing is kept, whoever sends the request.
describe("POST /files/upload-url, a course he has not said he may keep a copy of", () => {
  it.each([
    ["a file", FILE_BODY],
    ["a Loom link", LOOM_BODY],
  ])("409s %s with what to do, and keeps nothing", async (_what, body) => {
    courseMock.mockResolvedValue({ id: COURSE, terms_ok_at: null })
    const res = await post(body)
    expect(res.status).toBe(409)
    expect((await res.json()).error).toBe(`Tick "I'm allowed to keep a copy of this course", then add the files again.`)
    expect(courseMock).toHaveBeenCalledWith(BIZ, COURSE)
    expect(createFileMock).not.toHaveBeenCalled()
    expect(signedUrlMock).not.toHaveBeenCalled()
    expect(recordAuditMock).not.toHaveBeenCalled()
  })

  it.each([
    ["a file", FILE_BODY],
    ["a Loom link", LOOM_BODY],
  ])("404s %s for a course that is not in this business", async (_what, body) => {
    courseMock.mockResolvedValue(null)
    expect((await post(body)).status).toBe(404)
    expect(createFileMock).not.toHaveBeenCalled()
  })
})

// The list of courses goes by this date, and shows it as "Updated".
describe("POST /files/upload-url, the date of the course", () => {
  const BODIES = [
    ["a file", FILE_BODY],
    ["a Loom link", LOOM_BODY],
  ] as const

  it.each(BODIES)(
    "moves when %s is added, and his answer about keeping a copy stays as it was",
    async (_what, body) => {
      expect((await post(body)).status).toBe(201)
      // Nothing in the change but the date, which the DAL sets.
      expect(updateCourseMock.mock.calls).toEqual([[BIZ, COURSE, {}]])
    },
  )

  it.each(BODIES)("does not stop %s when it can't be moved", async (_what, body) => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {})
    updateCourseMock.mockRejectedValue(new Error("updateStudyCourse failed (57014): timeout"))
    expect((await post(body)).status).toBe(201)
    expect(logged).toHaveBeenCalledTimes(1)
    logged.mockRestore()
  })

  it("does not move when the file is refused", async () => {
    await post({ ...FILE_BODY, filename: "deck.pptx" })
    createFileMock.mockRejectedValue(new Error("createStudyFile failed: module not found"))
    await post({ ...FILE_BODY, module_id: ID })
    expect(updateCourseMock).not.toHaveBeenCalled()
  })
})

describe("POST /files/upload-url, a file", () => {
  it("creates the row with the resolved business id, a path containing it, and returns a signed PUT URL", async () => {
    const res = await post({ ...FILE_BODY, module_id: ID, lesson_id: ID2 })
    expect(res.status).toBe(201)
    const body = await res.json()
    expect(body.uploadUrl).toBe("https://storage.example/signed")
    expect(body.expiresInSeconds).toBe(900)

    const [biz, input] = createFileMock.mock.calls[0]
    expect(biz).toBe(BIZ)
    expect(input.status ?? "uploading").toBe("uploading")
    expect(input).toMatchObject({
      course_id: COURSE,
      module_id: ID,
      lesson_id: ID2,
      kind: "pdf",
      original_name: "Shoulder Notes (v2).pdf",
      mime: "application/pdf",
      size_bytes: 1000,
    })
    expect(input.storage_path).toMatch(new RegExp(`^study/${BIZ}/${COURSE}/[0-9a-f-]{36}-Shoulder_Notes_v2_.pdf$`))
    expect(body.storagePath).toBe(input.storage_path)
    expect(fileMock).toHaveBeenCalledWith(input.storage_path)
    expect(signedUrlMock.mock.calls[0][1]).toMatchObject({
      version: "v4",
      action: "write",
      contentType: "application/pdf",
    })
  })

  it("the row id is part of the storage path, so the path never collides", async () => {
    await post(FILE_BODY)
    const [, input] = createFileMock.mock.calls[0]
    expect(input.id).toBeTruthy()
    expect(input.storage_path).toContain(`/${input.id}-`)
  })

  it("writes no audit row (confirm does that)", async () => {
    await post(FILE_BODY)
    expect(recordAuditMock).not.toHaveBeenCalled()
  })

  it("400s slides with the exact message", async () => {
    const res = await post({ ...FILE_BODY, filename: "deck.pptx" })
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe("Slides can't be read directly. Save it as a PDF first, then upload the PDF.")
    expect(createFileMock).not.toHaveBeenCalled()
  })

  it("400s an unsupported type", async () => {
    const res = await post({ ...FILE_BODY, filename: "run.exe" })
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe(
      "Study can't read this kind of file. If you can, save it as a PDF and add that.",
    )
  })

  it("400s a file name that is too long, and says what to do", async () => {
    const res = await post({ ...FILE_BODY, filename: `${"a".repeat(252)}.pdf` })
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe(
      "That file name is too long. Give the file a shorter name, then add it again.",
    )
  })

  it("accepts exactly 200 MB and 400s one byte more", async () => {
    expect((await post({ ...FILE_BODY, size_bytes: 209715200 })).status).toBe(201)
    const res = await post({ ...FILE_BODY, size_bytes: 209715201 })
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe("This file is over 200 MB. Split it into parts, then add them.")
  })

  it("400s a 201 MB file", async () => {
    expect((await post({ ...FILE_BODY, size_bytes: 201 * 1024 * 1024 })).status).toBe(400)
    expect(createFileMock).not.toHaveBeenCalled()
  })

  it("400s a missing filename or a non-positive size", async () => {
    expect((await post({ ...FILE_BODY, filename: "" })).status).toBe(400)
    expect((await post({ ...FILE_BODY, size_bytes: 0 })).status).toBe(400)
  })

  it("404s a module or lesson that is not in this course and business (DAL link check), never 500", async () => {
    createFileMock.mockRejectedValue(new Error("createStudyFile failed: module not found"))
    expect((await post({ ...FILE_BODY, module_id: ID })).status).toBe(404)
    createFileMock.mockRejectedValue(new Error("createStudyFile failed: lesson not found"))
    expect((await post({ ...FILE_BODY, module_id: ID, lesson_id: ID2 })).status).toBe(404)
    createFileMock.mockRejectedValue(new Error("createStudyFile failed: course not found"))
    expect((await post(FILE_BODY)).status).toBe(404)
  })

  it("does not sign a URL when the row could not be created", async () => {
    createFileMock.mockRejectedValue(new Error("createStudyFile failed: course not found"))
    await post(FILE_BODY)
    expect(signedUrlMock).not.toHaveBeenCalled()
  })
})

describe("POST /files/upload-url, a big file", () => {
  const MB = 1024 * 1024
  const VIDEO = { ...FILE_BODY, filename: "talk.mp4", content_type: "video/mp4" }

  it("over 100 MB answers with a resumable session for this site, this type and this size", async () => {
    const res = await post({ ...VIDEO, size_bytes: 100 * MB + 1 })
    expect(res.status).toBe(201)
    const body = await res.json()
    expect(body).toMatchObject({ uploadUrl: "https://storage.example/session", resumable: true })
    const [, input] = createFileMock.mock.calls[0]
    expect(input).toMatchObject({ kind: "video", size_bytes: 100 * MB + 1 })
    expect(resumableMock).toHaveBeenCalledWith(input.storage_path, {
      origin: "https://www.darrenjpaul.com",
      metadata: { contentType: "video/mp4", contentLength: 100 * MB + 1 },
    })
    expect(signedUrlMock).not.toHaveBeenCalled()
  })

  it("opens the session for the origin the browser says it is on", async () => {
    const r = req("POST", "/files/upload-url", { ...VIDEO, size_bytes: 200 * MB })
    r.headers.set("origin", "http://localhost:3050")
    await POST(r as never)
    expect(resumableMock.mock.calls[0][1]).toMatchObject({ origin: "http://localhost:3050" })
  })

  it("exactly 100 MB still gets the signed PUT", async () => {
    const body = await (await post({ ...VIDEO, size_bytes: 100 * MB })).json()
    expect(body.uploadUrl).toBe("https://storage.example/signed")
    expect(body.resumable).toBeUndefined()
    expect(resumableMock).not.toHaveBeenCalled()
  })

  it("accepts a 5 GB video and refuses one byte more", async () => {
    expect((await post({ ...VIDEO, size_bytes: 5 * 1024 * MB })).status).toBe(201)
    createFileMock.mockClear()
    const res = await post({ ...VIDEO, size_bytes: 5 * 1024 * MB + 1 })
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe("This video is over 5 GB. Cut it into parts, then add them.")
    expect(createFileMock).not.toHaveBeenCalled()
  })

  it("removes the new row when the session can't be opened", async () => {
    resumableMock.mockRejectedValue(new Error("storage unavailable"))
    await expect(post({ ...VIDEO, size_bytes: 200 * MB })).rejects.toThrow("storage unavailable")
    expect(deleteFileMock).toHaveBeenCalledWith(BIZ, createFileMock.mock.calls[0][1].id)
  })
})

describe("POST /files/upload-url, a Loom link", () => {
  it("creates an uploaded row with no storage path, 201, audits file_uploaded", async () => {
    const res = await post(LOOM_BODY)
    expect(res.status).toBe(201)
    const [biz, input] = createFileMock.mock.calls[0]
    expect(biz).toBe(BIZ)
    expect(input).toMatchObject({
      course_id: COURSE,
      kind: "loom",
      source_url: "https://www.loom.com/share/abc123",
      original_name: "https://www.loom.com/share/abc123",
    })
    expect(input.storage_path ?? null).toBeNull()
    expect(signedUrlMock).not.toHaveBeenCalled()
    expect(auditFor("study.file_uploaded")).toMatchObject({ category: "admin_write", outcome: "success" })
  })

  it("creates the row as uploaded, not uploading", async () => {
    await post(LOOM_BODY)
    expect(createFileMock.mock.calls[0][1].status).toBe("uploaded")
  })

  it("names the row by the title when given, and links the module", async () => {
    const res = await post({ ...LOOM_BODY, title: "Warm-up demo", module_id: ID })
    expect(res.status).toBe(201)
    const [, input] = createFileMock.mock.calls[0]
    expect(input.original_name).toBe("Warm-up demo")
    expect(input.module_id).toBe(ID)
  })

  it("names the row by the video's title from Loom, asked about this link with a time limit", async () => {
    loomAnswers({ type: "video", title: "  How to Train Serratus Anterior  " })
    expect((await post(LOOM_BODY)).status).toBe(201)
    expect(createFileMock.mock.calls[0][1].original_name).toBe("How to Train Serratus Anterior")
    const [url, init] = fetchMock.mock.calls[0]
    expect(url).toBe("https://www.loom.com/v1/oembed?url=https%3A%2F%2Fwww.loom.com%2Fshare%2Fabc123")
    expect(init.signal).toBeInstanceOf(AbortSignal)
  })

  it("prefers Loom's title to the one sent, which for a saved link can end in _ Loom", async () => {
    loomAnswers({ title: "How to Train Serratus Anterior" })
    await post({ ...LOOM_BODY, title: "How to Train Serratus Anterior _ Loom" })
    expect(createFileMock.mock.calls[0][1].original_name).toBe("How to Train Serratus Anterior")
  })

  it("cuts Loom's title to 200 characters", async () => {
    loomAnswers({ title: "x".repeat(300) })
    await post(LOOM_BODY)
    expect(createFileMock.mock.calls[0][1].original_name).toBe("x".repeat(200))
  })

  it.each([
    ["a 404 (private or deleted video)", () => loomAnswers({ title: "Not this" }, 404)],
    ["no title", () => loomAnswers({ type: "video" })],
    ["a blank title", () => loomAnswers({ title: "   " })],
    ["a title that is not text", () => loomAnswers({ title: 42 })],
    ["an answer that is not JSON", () => fetchMock.mockResolvedValue(new Response("<html>", { status: 200 }))],
    ["no answer in time", () => fetchMock.mockRejectedValue(new DOMException("timed out", "TimeoutError"))],
  ])("with %s from Loom, uses the title sent, else the link", async (_, answer) => {
    answer()
    await post({ ...LOOM_BODY, title: "Warm-up demo" })
    expect(createFileMock.mock.calls[0][1].original_name).toBe("Warm-up demo")
    answer()
    await post(LOOM_BODY)
    expect(createFileMock.mock.calls[1][1].original_name).toBe("https://www.loom.com/share/abc123")
  })

  it("does not ask Loom when the course has no keep-a-copy tick", async () => {
    loomAnswers({ title: "How to Train Serratus Anterior" })
    courseMock.mockResolvedValue({ id: COURSE, terms_ok_at: null })
    expect((await post(LOOM_BODY)).status).toBe(409)
    expect(fetchMock).not.toHaveBeenCalled()
    expect(createFileMock).not.toHaveBeenCalled()
  })

  it.each([
    "http://www.loom.com/share/abc",
    "https://evil.com/share/abc",
    "https://loom.com.evil.com/share/abc",
    "https://www.loom.com/login",
    "https://www.loom.com/",
    "not a url",
  ])("400s %s", async (source_url) => {
    const res = await post({ ...LOOM_BODY, source_url })
    expect(res.status).toBe(400)
    expect((await res.json()).error).toBe(
      "That doesn't look like a Loom link. Open the video in Loom, copy its link, then paste it here.",
    )
    expect(createFileMock).not.toHaveBeenCalled()
  })

  it.each(["https://loom.com/share/abc", "https://www.loom.com/embed/abc"])("accepts %s", async (source_url) => {
    expect((await post({ ...LOOM_BODY, source_url })).status).toBe(201)
  })

  it("404s a module from another course or business", async () => {
    createFileMock.mockRejectedValue(new Error("createStudyFile failed: module not found"))
    expect((await post({ ...LOOM_BODY, module_id: ID })).status).toBe(404)
  })
})
