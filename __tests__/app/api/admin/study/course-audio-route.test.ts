// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest"
import { resetStudyRoute, expectGuards, req, params, BIZ, COURSE } from "@/__tests__/helpers/study-route"

const getCourseMock = vi.fn()
const getOutputMock = vi.fn()
const signMock = vi.fn()
vi.mock("@/lib/auth", async () => (await import("@/__tests__/helpers/study-route")).authModule())
vi.mock("@/lib/permissions/guard", async () => (await import("@/__tests__/helpers/study-route")).guardModule())
vi.mock("@/lib/tenancy/resolve", async () => (await import("@/__tests__/helpers/study-route")).tenantModule())
vi.mock("@/lib/db/study-courses", () => ({ getStudyCourse: (...a: unknown[]) => getCourseMock(...a) }))
vi.mock("@/lib/db/study-outputs", () => ({ getStudyOutput: (...a: unknown[]) => getOutputMock(...a) }))
vi.mock("@/lib/firebase-admin", () => ({
  getAdminStorage: () => ({
    bucket: () => ({ file: (p: string) => ({ getSignedUrl: (o: unknown) => signMock(p, o) }) }),
  }),
}))

import { GET } from "@/app/api/admin/study/courses/[id]/audio/route"

const PATH = `study/${BIZ}/${COURSE}/audio/run-1.mp3`
const SIGNED = "https://storage.example/signed?sig=abc"
const MADE = "2026-12-18T10:00:00+00:00"
const THIS = `?made=${encodeURIComponent(MADE)}`
const get = (query = THIS, id = COURSE) =>
  GET(req("GET", `/courses/${id}/audio${query}`), { params: params({ id }).params as never })

async function expectNotFound(res: Response) {
  expect(res.status).toBe(404)
  expect(res.headers.get("location")).toBeNull()
  expect(signMock).not.toHaveBeenCalled()
}

beforeEach(() => {
  resetStudyRoute()
  getCourseMock.mockResolvedValue({ id: COURSE, title: "Shoulder rehab" })
  getOutputMock.mockResolvedValue({ status: "generating", generated_at: MADE, content: { audio_path: PATH } })
  signMock.mockResolvedValue([SIGNED])
})

describe("GET /courses/[id]/audio", () => {
  expectGuards(() => get(), [getCourseMock, getOutputMock, signMock])

  it("redirects to an address that works for 8 hours, and keeps no copy of the redirect", async () => {
    const before = Date.now()
    const res = await get()
    expect(res.status).toBe(302)
    expect(res.headers.get("location")).toBe(SIGNED)
    expect(res.headers.get("cache-control")).toBe("private, no-store")
    expect(getCourseMock).toHaveBeenCalledWith(BIZ, COURSE)
    expect(getOutputMock).toHaveBeenCalledWith(BIZ, COURSE, "audio")
    const [path, options] = signMock.mock.calls[0]
    expect(path).toBe(PATH)
    expect(options).toEqual({ version: "v4", action: "read", expires: expect.any(Number) })
    expect((options.expires - before) / 3_600_000).toBeCloseTo(8, 2)
  })

  it.each([
    ["Shoulder rehab", "Shoulder rehab.mp3", "Shoulder%20rehab.mp3"],
    ['Neck: part 1/2 "new"\r\nX-Bad: 1', "Neck part 1 2 new X-Bad 1.mp3", "Neck%20part%201%202%20new%20X-Bad%201.mp3"],
    ["Épaule 50%", "_paule 50_.mp3", "%C3%89paule%2050%25.mp3"],
    ["???", "Course.mp3", "Course.mp3"],
  ])("a download of %j is named after the course", async (title, plain, exact) => {
    getCourseMock.mockResolvedValue({ id: COURSE, title })
    await get(`${THIS}&download=1`)
    expect(signMock.mock.calls[0][1].responseDisposition).toBe(
      `attachment; filename="${plain}"; filename*=UTF-8''${exact}`,
    )
  })

  it("404s a malformed id, another business's course, and a course with no audio", async () => {
    await expectNotFound(await get(THIS, "nope"))
    expect(getCourseMock).not.toHaveBeenCalled()
    getCourseMock.mockResolvedValue(null)
    await expectNotFound(await get())
    expect(getOutputMock).not.toHaveBeenCalled()
    getCourseMock.mockResolvedValue({ id: COURSE, title: "x" })
    for (const output of [null, { status: "failed", content: null }]) {
      getOutputMock.mockResolvedValue(output)
      await expectNotFound(await get())
    }
  })

  it.each(["", "?made=2026-12-17T10%3A00%3A00%2B00%3A00", "?download=1"])(
    "an address that is not this audio's (%s) is refused, never given the new one",
    async (query) => {
      const res = await get(query)
      expect(res.status).toBe(409)
      expect(await res.json()).toEqual({ error: "This audio was made again. Refresh the page to hear the new one." })
      expect(signMock).not.toHaveBeenCalled()
    },
  )

  it.each([`study/biz-2/${COURSE}/audio/a.mp3`, `study/${BIZ}/other/audio/a.mp3`, `study/${BIZ}/${COURSE}/f1/a.mp4`])(
    "never signs a path outside the course's own audio: %s",
    async (audio_path) => {
      getOutputMock.mockResolvedValue({ generated_at: MADE, content: { audio_path } })
      await expectNotFound(await get())
    },
  )
})
