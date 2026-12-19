// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest"
import { resetStudyRoute, expectGuards, req, params, BIZ, COURSE, ID, ID2 } from "@/__tests__/helpers/study-route"
import { createStudyRecorder, expectAllScoped, type RecordedQuery } from "@/__tests__/helpers/study-recorder"

const fromMock = vi.fn()
const signMock = vi.fn()
let rows: Record<string, unknown>[] = []
let dbError: { message: string } | null = null
const respond = (q: RecordedQuery) => ({
  data: rows.find((r) => q.ops.every(([m, [column, value]]) => m !== "eq" || r[column as string] === value)) ?? null,
  error: dbError,
})
let rec = createStudyRecorder(respond)

vi.mock("@/lib/auth", async () => (await import("@/__tests__/helpers/study-route")).authModule())
vi.mock("@/lib/permissions/guard", async () => (await import("@/__tests__/helpers/study-route")).guardModule())
vi.mock("@/lib/tenancy/resolve", async () => (await import("@/__tests__/helpers/study-route")).tenantModule())
vi.mock("@/lib/supabase", () => ({
  createServiceRoleClient: () => ({
    from: (table: string) => {
      fromMock(table)
      return rec.client.from(table)
    },
  }),
}))
vi.mock("@/lib/firebase-admin", () => ({
  getAdminStorage: () => ({
    bucket: () => ({ file: (p: string) => ({ getSignedUrl: (o: unknown) => signMock(p, o) }) }),
  }),
}))

import { GET } from "@/app/api/admin/study/passages/[id]/picture/route"

const PATH = `study/${BIZ}/${COURSE}/f1/pages/4.webp`
const SIGNED = "https://storage.example/signed?sig=abc"
const passage = (extra: object = {}) => ({ id: ID, business_id: BIZ, snapshot_path: PATH, ...extra })
const get = (id = ID) => GET(req("GET", `/passages/${id}/picture`), { params: params({ id }).params as never })

/** Refused as if it did not exist: nothing signed, and nothing in the answer but that it is not here. */
async function expectNotFound(res: Response) {
  expect(res.status).toBe(404)
  expect(await res.json()).toEqual({ error: "This is not here any more. Refresh the page." })
  expect(res.headers.get("location")).toBeNull()
  expect(signMock).not.toHaveBeenCalled()
}

beforeEach(() => {
  resetStudyRoute()
  rows = [passage()]
  dbError = null
  rec = createStudyRecorder(respond)
  signMock.mockResolvedValue([SIGNED])
})

describe("GET /passages/[id]/picture", () => {
  expectGuards(() => get(), [fromMock, signMock])

  it("redirects to an address signed for an hour, kept by this browser for less than that", async () => {
    const before = Date.now()
    const res = await get()
    expect(res.status).toBe(302)
    expect(res.headers.get("location")).toBe(SIGNED)
    const [path, options] = signMock.mock.calls[0]
    expect(path).toBe(PATH)
    expect(options).toMatchObject({ version: "v4", action: "read" })
    const signedFor = options.expires - before
    expect(signedFor).toBeGreaterThanOrEqual(60 * 60 * 1000)
    expect(signedFor).toBeLessThan(61 * 60 * 1000)
    expect(res.headers.get("cache-control")).toBe("private, max-age=3000")
    expectAllScoped(rec.queries, BIZ)
  })

  it("404s a malformed id without asking the database", async () => {
    await expectNotFound(await get("not-an-id"))
    expect(fromMock).not.toHaveBeenCalled()
  })

  it("404s an unknown one", async () => {
    await expectNotFound(await get(ID2))
  })

  it("404s another business's", async () => {
    // Its path is in OUR folder, so only the business filter can refuse it.
    rows = [passage({ business_id: "biz-2" })]
    await expectNotFound(await get())
  })

  it("404s one with no picture", async () => {
    rows = [passage({ snapshot_path: null })]
    await expectNotFound(await get())
  })

  it.each([
    "study/biz-2/c/f/pages/1.webp",
    `study/${BIZ}-other/c/f/pages/1.webp`,
    `other/study/${BIZ}/c/f/pages/1.webp`,
    "exercise-videos/a.mp4",
  ])("refuses a path outside the business's folder: %s", async (snapshot_path) => {
    rows = [passage({ snapshot_path })]
    await expectNotFound(await get())
  })

  it("a database error never names the path", async () => {
    dbError = { message: "down" }
    const err = (await get().catch((e: unknown) => e)) as Error
    expect(err.message).toContain("down")
    expect(err.message).not.toContain("study/")
  })
})
