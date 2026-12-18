// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest"
import { resetStudyRoute, expectGuards, req, params, BIZ, COURSE, ID } from "@/__tests__/helpers/study-route"

const getMock = vi.fn()
const fileMock = vi.fn()
const existsMock = vi.fn()
const downloadMock = vi.fn()
const signMock = vi.fn()

vi.mock("@/lib/auth", async () => (await import("@/__tests__/helpers/study-route")).authModule())
vi.mock("@/lib/permissions/guard", async () => (await import("@/__tests__/helpers/study-route")).guardModule())
vi.mock("@/lib/audit/record", async () => (await import("@/__tests__/helpers/study-route")).recordModule())
vi.mock("@/lib/tenancy/resolve", async () => (await import("@/__tests__/helpers/study-route")).tenantModule())
vi.mock("@/lib/db/study-files", () => ({ getStudyFile: (...a: unknown[]) => getMock(...a) }))
vi.mock("@/lib/firebase-admin", () => ({
  getAdminStorage: () => ({
    bucket: () => ({
      file: (p: string) => {
        fileMock(p)
        return {
          exists: () => existsMock(p),
          download: () => downloadMock(p),
          getSignedUrl: (o: unknown) => signMock(p, o),
        }
      },
    }),
  }),
}))

import { GET } from "@/app/api/admin/study/files/[id]/pages/route"

const DIR = `study/${BIZ}/${COURSE}/${ID}`
const FILE = {
  id: ID,
  business_id: BIZ,
  course_id: COURSE,
  original_name: "Shoulder.pdf",
  kind: "pdf",
  status: "ready",
  page_count: 2,
  storage_path: `${DIR}-Shoulder.pdf`,
  source_url: null,
}
const PAGES_JSON = {
  version: 1,
  fileId: ID,
  kind: "pdf",
  pages: [
    { n: 1, text: "Serratus anterior", image: "pages/1.webp", readBy: "text" },
    { n: 2, text: "A diagram of the scapula", image: "pages/2.webp", readBy: "vision" },
  ],
  costUsd: 0.001,
  model: "anthropic/claude-haiku-5.5",
}
const get = (id = ID) => GET(req("GET", `/files/${id}/pages`) as never, params({ id }))

beforeEach(() => {
  resetStudyRoute()
  getMock.mockResolvedValue({ ...FILE })
  existsMock.mockResolvedValue([true])
  downloadMock.mockResolvedValue([Buffer.from(JSON.stringify(PAGES_JSON))])
  signMock.mockImplementation(async (p: string) => [`https://signed.example/${p}`])
})

describe("GET /files/[id]/pages, guards", () => {
  expectGuards(() => get(), [getMock, fileMock])
})

describe("GET /files/[id]/pages", () => {
  it("404s a file that is not in this business, reading no storage", async () => {
    getMock.mockResolvedValue(null)
    expect((await get()).status).toBe(404)
    expect(getMock).toHaveBeenCalledWith(BIZ, ID)
    expect(fileMock).not.toHaveBeenCalled()
  })

  it("404s a malformed id without asking the database", async () => {
    expect((await get("not-a-uuid")).status).toBe(404)
    expect(getMock).not.toHaveBeenCalled()
  })

  it("409s a file with no pages.json yet", async () => {
    existsMock.mockResolvedValue([false])
    const res = await get()
    expect(res.status).toBe(409)
    expect(await res.json()).toEqual({ error: "This file hasn't been read yet." })
    expect(fileMock).toHaveBeenCalledWith(`${DIR}/pages.json`)
    expect(downloadMock).not.toHaveBeenCalled()
  })

  it("returns the file, each page with a 60-minute signed read URL, and the sections", async () => {
    const before = Date.now()
    const res = await get()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({
      file: { id: ID, original_name: "Shoulder.pdf", kind: "pdf", status: "ready", page_count: 2, source_url: null },
      pages: [
        { n: 1, text: "Serratus anterior", imageUrl: `https://signed.example/${DIR}/pages/1.webp`, readBy: "text" },
        {
          n: 2,
          text: "A diagram of the scapula",
          imageUrl: `https://signed.example/${DIR}/pages/2.webp`,
          readBy: "vision",
        },
      ],
      sections: [],
      segments: [],
    })
    // The path is built from THIS business's id, and every page picture is signed once.
    expect(downloadMock).toHaveBeenCalledWith(`${DIR}/pages.json`)
    expect(signMock).toHaveBeenCalledTimes(2)
    for (const [path, opts] of signMock.mock.calls) {
      expect(path.startsWith(`study/${BIZ}/`)).toBe(true)
      expect(opts).toMatchObject({ version: "v4", action: "read" })
      const expires = (opts as { expires: number }).expires
      expect(expires - before).toBeGreaterThanOrEqual(60 * 60 * 1000)
      expect(expires - before).toBeLessThan(61 * 60 * 1000)
    }
  })

  it("a document has sections and no pages, and signs nothing", async () => {
    getMock.mockResolvedValue({ ...FILE, kind: "document", page_count: null, original_name: "Notes.docx" })
    downloadMock.mockResolvedValue([
      Buffer.from(
        JSON.stringify({
          ...PAGES_JSON,
          kind: "document",
          pages: [],
          sections: [{ heading: "Cues", text: "Ribs down" }],
        }),
      ),
    ])
    const body = await (await get()).json()
    expect(body.pages).toEqual([])
    expect(body.sections).toEqual([{ heading: "Cues", text: "Ribs down" }])
    expect(signMock).not.toHaveBeenCalled()
  })

  it("a Loom has its timed lines and its link, and signs nothing", async () => {
    const url = "https://www.loom.com/share/abc123"
    getMock.mockResolvedValue({ ...FILE, kind: "loom", page_count: null, storage_path: null, source_url: url })
    const segments = [{ start: 0, end: 7, text: "A made-up line." }]
    downloadMock.mockResolvedValue([Buffer.from(JSON.stringify({ ...PAGES_JSON, kind: "loom", pages: [], segments }))])
    const body = await (await get()).json()
    expect(body.segments).toEqual(segments)
    expect(body.file.source_url).toBe(url)
    expect(signMock).not.toHaveBeenCalled()
  })

  it("a video has its timed lines, why it has no pictures, and a signed address that outlives it", async () => {
    const before = Date.now()
    getMock.mockResolvedValue({ ...FILE, kind: "video", page_count: null, storage_path: `${DIR}-talk.mp4` })
    const segments = [{ start: 0, end: 7, text: "A made-up line." }]
    const framesError = "No pictures could be taken from this video."
    downloadMock.mockResolvedValue([
      Buffer.from(JSON.stringify({ ...PAGES_JSON, kind: "video", pages: [], segments, framesError })),
    ])
    const body = await (await get()).json()
    expect(body).toMatchObject({ segments, framesError, videoUrl: `https://signed.example/${DIR}-talk.mp4` })
    const [path, opts] = signMock.mock.calls[0]
    expect(path.startsWith(`study/${BIZ}/`)).toBe(true)
    expect(opts).toMatchObject({ version: "v4", action: "read" })
    expect(opts.expires - before).toBeGreaterThan(4 * 60 * 60 * 1000)
  })
})
