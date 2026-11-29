// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest"

const authMock = vi.fn()
const canAccess = vi.fn()
const tenant = vi.fn()
const db = vi.hoisted(() => ({ listLinks: vi.fn(), linkAthlete: vi.fn() }))
const getClients = vi.fn()
const listAthletes = vi.fn()
const outputAccessToken = vi.fn()
const recordAudit = vi.fn()

vi.mock("@/lib/auth", () => ({ auth: () => authMock() }))
vi.mock("@/lib/permissions/guard", () => ({ canAccessAdminPath: (...a: unknown[]) => canAccess(...a) }))
vi.mock("@/lib/audit/with-audit", () => ({ withAudit: (_o: unknown, h: unknown) => h }))
vi.mock("@/lib/audit/record", () => ({ recordAudit: (...a: unknown[]) => recordAudit(...a) }))
vi.mock("@/lib/tenancy/resolve", () => ({ resolveAdminTenantForRequest: (...a: unknown[]) => tenant(...a) }))
vi.mock("@/lib/db/output-sports", () => db)
vi.mock("@/lib/db/users", () => ({ getClients: () => getClients() }))
vi.mock("@/lib/output-sports/api", async (orig) => ({
  ...(await orig<typeof import("@/lib/output-sports/api")>()),
  listAthletes: (...a: unknown[]) => listAthletes(...a),
}))
vi.mock("@/lib/output-sports/sync", async (orig) => ({
  ...(await orig<typeof import("@/lib/output-sports/sync")>()),
  outputAccessToken: (...a: unknown[]) => outputAccessToken(...a),
}))

import { GET, POST } from "@/app/api/admin/output-sports/matches/route"
import { OutputAuthError } from "@/lib/output-sports/api"

const url = "http://localhost/api/admin/output-sports/matches"
const post = (body: unknown) => new Request(url, { method: "POST", body: JSON.stringify(body) })
const ctx = { params: Promise.resolve({}) }
const athlete = (id: string, fullName: string) => ({
  id,
  fullName,
  firstName: null,
  lastName: null,
  dateOfBirth: null,
  externalId: null,
})
const C1 = "11111111-1111-4111-8111-111111111111"
const C2 = "22222222-2222-4222-8222-222222222222"
const C3 = "33333333-3333-4333-8333-333333333333"

beforeEach(() => {
  vi.clearAllMocks()
  authMock.mockResolvedValue({ user: { id: "admin-1", role: "admin" } })
  canAccess.mockResolvedValue(true)
  tenant.mockResolvedValue({ businessId: "biz-A" })
  outputAccessToken.mockResolvedValue("access")
  listAthletes.mockResolvedValue([athlete("a1", "Chris Hall"), athlete("a2", "Sam Lee"), athlete("a3", "Jo Park")])
  getClients.mockResolvedValue([
    { id: C1, first_name: "Chris", last_name: "Hall", email: "chris@example.com" },
    { id: C2, first_name: "Sam", last_name: "Lee", email: "sam@example.com" },
    { id: C3, first_name: "Jo", last_name: "Park", email: "jo@example.com" },
  ])
  // Jo Park is already linked.
  db.listLinks.mockResolvedValue([{ client_user_id: C3, output_athlete_id: "a3" }])
  db.linkAthlete.mockImplementation(async (_b: string, c: string, a: { id: string }) => ({
    client_user_id: c,
    output_athlete_id: a.id,
  }))
})

describe("GET /api/admin/output-sports/matches", () => {
  it("lists each unlinked exact pair with the client's name and email, for the caller's business", async () => {
    const res = await GET(new Request(url))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.matches).toEqual([
      {
        athleteId: "a1",
        athleteName: "Chris Hall",
        clientId: C1,
        clientName: "Chris Hall",
        clientEmail: "chris@example.com",
      },
      { athleteId: "a2", athleteName: "Sam Lee", clientId: C2, clientName: "Sam Lee", clientEmail: "sam@example.com" },
    ])
    expect(body.ambiguous).toBe(0)
    expect(db.listLinks).toHaveBeenCalledWith("biz-A")
    expect(outputAccessToken).toHaveBeenCalledWith("biz-A")
  })

  it("refuses a caller without admin access", async () => {
    canAccess.mockResolvedValue(false)
    expect((await GET(new Request(url))).status).toBe(403)
    expect(listAthletes).not.toHaveBeenCalled()
  })

  it("answers 409, not 401/403, when Output refuses the saved connection", async () => {
    outputAccessToken.mockRejectedValue(new OutputAuthError("OAuth error. Invalid refresh token!"))
    const res = await GET(new Request(url))
    expect(res.status).toBe(409)
    expect((await res.json()).error).toContain("Reconnect it in Settings")
  })
})

describe("POST /api/admin/output-sports/matches", () => {
  it("links every pair it was sent that is still an exact match, and audits each client", async () => {
    const res = await POST(
      post({
        pairs: [
          { athleteId: "a1", clientId: C1 },
          { athleteId: "a2", clientId: C2 },
        ],
      }),
      ctx,
    )
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ linked: 2, skipped: 0 })
    expect(db.linkAthlete).toHaveBeenCalledWith("biz-A", C1, { id: "a1", name: "Chris Hall" }, "admin-1")
    expect(db.linkAthlete).toHaveBeenCalledWith("biz-A", C2, { id: "a2", name: "Sam Lee" }, "admin-1")
    expect(recordAudit).toHaveBeenCalledTimes(2)
    expect(recordAudit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "output_sports.athlete_linked", target: { type: "user", id: C1 } }),
    )
  })

  it("never links a pair the server does not find as an exact match now", async () => {
    // a1 -> C2 was never a match; a3 -> C3 is already linked; a2 -> C2 is real.
    const res = await POST(
      post({
        pairs: [
          { athleteId: "a1", clientId: C2 },
          { athleteId: "a3", clientId: C3 },
          { athleteId: "a2", clientId: C2 },
        ],
      }),
      ctx,
    )
    expect(await res.json()).toEqual({ linked: 1, skipped: 2 })
    expect(db.linkAthlete).toHaveBeenCalledTimes(1)
    expect(db.linkAthlete).toHaveBeenCalledWith("biz-A", C2, { id: "a2", name: "Sam Lee" }, "admin-1")
  })

  it("counts an athlete linked by someone else in the meantime as skipped", async () => {
    db.linkAthlete.mockResolvedValue("taken")
    const res = await POST(post({ pairs: [{ athleteId: "a1", clientId: C1 }] }), ctx)
    expect(await res.json()).toEqual({ linked: 0, skipped: 1 })
    expect(recordAudit).not.toHaveBeenCalled()
  })

  it("rejects an empty or malformed list without calling Output", async () => {
    expect((await POST(post({ pairs: [] }), ctx)).status).toBe(400)
    expect((await POST(post({ pairs: [{ athleteId: "a1", clientId: "not-a-uuid" }] }), ctx)).status).toBe(400)
    expect(listAthletes).not.toHaveBeenCalled()
  })

  it("refuses a caller without admin access", async () => {
    canAccess.mockResolvedValue(false)
    expect((await POST(post({ pairs: [{ athleteId: "a1", clientId: C1 }] }), ctx)).status).toBe(403)
    expect(db.linkAthlete).not.toHaveBeenCalled()
  })
})
