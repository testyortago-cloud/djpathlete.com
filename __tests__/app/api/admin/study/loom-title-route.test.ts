// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest"
import { expectGuards, req, resetStudyRoute } from "@/__tests__/helpers/study-route"

const fetchMock = vi.fn()
vi.stubGlobal("fetch", (...a: unknown[]) => fetchMock(...a))
vi.mock("@/lib/auth", async () => (await import("@/__tests__/helpers/study-route")).authModule())
vi.mock("@/lib/permissions/guard", async () => (await import("@/__tests__/helpers/study-route")).guardModule())
vi.mock("@/lib/tenancy/resolve", async () => (await import("@/__tests__/helpers/study-route")).tenantModule())

import { POST } from "@/app/api/admin/study/files/loom-title/route"

const LINK = "https://www.loom.com/share/abc123"
const post = (body: unknown = { source_url: LINK }) => POST(req("POST", "/files/loom-title", body))

beforeEach(resetStudyRoute)

describe("POST /files/loom-title", () => {
  expectGuards(() => post(), [fetchMock])

  it("answers the video's own title", async () => {
    fetchMock.mockResolvedValue(Response.json({ title: " Shoulder rehab, part 1 " }))
    const res = await post()
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ title: "Shoulder rehab, part 1" })
    expect(fetchMock.mock.calls[0][0]).toBe(`https://www.loom.com/v1/oembed?url=${encodeURIComponent(LINK)}`)
  })

  it("answers null when Loom gives none, as for a private video", async () => {
    fetchMock.mockResolvedValue(new Response("", { status: 404 }))
    expect(await (await post()).json()).toEqual({ title: null })
  })

  it.each([["https://example.com/share/abc"], ["http://www.loom.com/share/abc"], ["https://www.loom.com/looms"], [7]])(
    "asks nobody about %s",
    async (source_url) => {
      expect((await post({ source_url })).status).toBe(400)
      expect(fetchMock).not.toHaveBeenCalled()
    },
  )
})
