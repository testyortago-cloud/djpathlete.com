import { describe, it, expect, vi, beforeEach } from "vitest"

const authMock = vi.fn()
const canAccessAdminPathMock = vi.fn()
const listPlansMock = vi.fn()
const createPlanMock = vi.fn()

vi.mock("@/lib/auth", () => ({ auth: () => authMock() }))
vi.mock("@/lib/permissions/guard", () => ({
  canAccessAdminPath: (...a: unknown[]) => canAccessAdminPathMock(...a),
}))
vi.mock("@/lib/db/membership-plans", () => ({
  listAllMembershipPlans: (...a: unknown[]) => listPlansMock(...a),
  createMembershipPlan: (...a: unknown[]) => createPlanMock(...a),
}))

import { GET, POST } from "@/app/api/admin/memberships/plans/route"

const ADMIN = { id: "coach-1", role: "admin" }
const STAFF = { id: "staff-1", role: "staff", permissions: { commerce: "edit" } }
const VALID = { name: "Weekly", priceCents: 5000, billingInterval: "week" }

const post = (b: Record<string, unknown>) =>
  new Request("http://x/api/admin/memberships/plans", {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(b),
  })

beforeEach(() => {
  vi.clearAllMocks()
  authMock.mockResolvedValue({ user: ADMIN })
  canAccessAdminPathMock.mockResolvedValue(true)
  listPlansMock.mockResolvedValue([{ id: "p1" }])
  createPlanMock.mockResolvedValue({ id: "p2" })
})

describe("GET /api/admin/memberships/plans", () => {
  it("admin is allowed", async () => {
    const res = await GET()
    expect(res.status).toBe(200)
    expect((await res.json()).plans).toEqual([{ id: "p1" }])
  })

  it("staff the registry grants are allowed", async () => {
    authMock.mockResolvedValue({ user: STAFF })
    expect((await GET()).status).toBe(200)
    expect(canAccessAdminPathMock).toHaveBeenCalledWith(STAFF)
  })

  it("staff the registry refuses get 403", async () => {
    authMock.mockResolvedValue({ user: STAFF })
    canAccessAdminPathMock.mockResolvedValue(false)
    expect((await GET()).status).toBe(403)
    expect(listPlansMock).not.toHaveBeenCalled()
  })

  it("no session gets 403", async () => {
    authMock.mockResolvedValue(null)
    expect((await GET()).status).toBe(403)
  })
})

describe("POST /api/admin/memberships/plans", () => {
  it("admin creates a plan", async () => {
    const res = await POST(post(VALID))
    expect(res.status).toBe(201)
    expect(createPlanMock).toHaveBeenCalledWith(
      expect.objectContaining({ name: "Weekly", price_cents: 5000, billing_interval: "week" }),
    )
  })

  it("staff the registry grants create a plan", async () => {
    authMock.mockResolvedValue({ user: STAFF })
    expect((await POST(post(VALID))).status).toBe(201)
  })

  it("staff the registry refuses get 403 and nothing is written", async () => {
    authMock.mockResolvedValue({ user: STAFF })
    canAccessAdminPathMock.mockResolvedValue(false)
    expect((await POST(post(VALID))).status).toBe(403)
    expect(createPlanMock).not.toHaveBeenCalled()
  })

  it("400 on an invalid plan", async () => {
    expect((await POST(post({ name: "" }))).status).toBe(400)
  })
})
