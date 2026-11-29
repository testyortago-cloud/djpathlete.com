import { describe, it, expect, vi, beforeEach } from "vitest"

const authMock = vi.fn()
const addFavorite = vi.fn()
const removeFavorite = vi.fn()
const recordAudit = vi.fn()
const listAssignedClientIds = vi.fn()

vi.mock("@/lib/auth", () => ({ auth: () => authMock() }))
vi.mock("@/lib/db/exercise-favorites", () => ({
  addFavorite: (...a: unknown[]) => addFavorite(...a),
  removeFavorite: (...a: unknown[]) => removeFavorite(...a),
}))
vi.mock("@/lib/audit/record", () => ({ recordAudit: (...a: unknown[]) => recordAudit(...a) }))
vi.mock("@/lib/db/team-members", () => ({
  listAssignedClientIds: (...a: unknown[]) => listAssignedClientIds(...a),
}))
// The proxy stamps the path it gated; canAccessAdminPath re-reads it for staff.
vi.mock("next/headers", () => ({
  headers: async () =>
    new Headers({ "x-djp-admin-path": "/api/admin/clients/client-9/exercise-favorites", "x-djp-admin-method": "POST" }),
}))

import { POST, DELETE } from "@/app/api/admin/clients/[id]/exercise-favorites/route"

const UUID = "11111111-1111-1111-8111-111111111111"
const params = Promise.resolve({ id: "client-9" })
function req(body: unknown, method = "POST") {
  return new Request("http://localhost/x", { method, body: JSON.stringify(body) })
}
const coach = { user: { id: "coach-1", role: "staff", permissions: { clients: true } } }

beforeEach(() => {
  authMock.mockReset()
  addFavorite.mockReset()
  removeFavorite.mockReset()
  recordAudit.mockReset()
  listAssignedClientIds.mockReset()
})

describe("admin exercise-favorites route", () => {
  it("403s for non-admins on POST", async () => {
    authMock.mockResolvedValue({ user: { id: "u", role: "client" } })
    const res = await POST(req({ exerciseId: UUID }), { params })
    expect(res.status).toBe(403)
  })

  it("adds on behalf with source=admin and createdBy=admin", async () => {
    authMock.mockResolvedValue({ user: { id: "admin-1", role: "admin" } })
    const res = await POST(req({ exerciseId: UUID }), { params })
    expect(res.status).toBe(200)
    expect(addFavorite).toHaveBeenCalledWith("client-9", UUID, { createdBy: "admin-1", source: "admin" })
    expect(recordAudit.mock.calls[0][0].actor).toEqual({ id: "admin-1", role: "admin" })
  })

  it("removes on behalf", async () => {
    authMock.mockResolvedValue({ user: { id: "admin-1", role: "admin" } })
    const res = await DELETE(req({ exerciseId: UUID }, "DELETE"), { params })
    expect(res.status).toBe(200)
    expect(removeFavorite).toHaveBeenCalledWith("client-9", UUID)
  })

  it("403s for non-admins on DELETE", async () => {
    authMock.mockResolvedValue(null)
    const res = await DELETE(req({ exerciseId: UUID }, "DELETE"), { params })
    expect(res.status).toBe(403)
  })

  it("staff assigned to the client may add, and the audit row says staff", async () => {
    authMock.mockResolvedValue(coach)
    listAssignedClientIds.mockResolvedValue(["client-9"])
    const res = await POST(req({ exerciseId: UUID }), { params })
    expect(res.status).toBe(200)
    expect(addFavorite).toHaveBeenCalledWith("client-9", UUID, { createdBy: "coach-1", source: "admin" })
    expect(recordAudit.mock.calls[0][0].actor).toEqual({ id: "coach-1", role: "staff" })
  })

  it("staff NOT assigned to the client get 403 and nothing changes", async () => {
    authMock.mockResolvedValue(coach)
    listAssignedClientIds.mockResolvedValue(["someone-else"])
    expect((await POST(req({ exerciseId: UUID }), { params })).status).toBe(403)
    expect((await DELETE(req({ exerciseId: UUID }, "DELETE"), { params })).status).toBe(403)
    expect(addFavorite).not.toHaveBeenCalled()
    expect(removeFavorite).not.toHaveBeenCalled()
    expect(recordAudit).not.toHaveBeenCalled()
  })
})
