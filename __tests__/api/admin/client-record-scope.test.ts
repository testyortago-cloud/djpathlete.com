// @vitest-environment node
//
// PATCH/DELETE /api/admin/clients/[id] checked only the registry until
// 2026-11-29. A teammate holding `clients` could PATCH the OWNER's email to
// their own and sign in through a reset (an account takeover), or delete any
// user. The real canViewClient runs here; only the assignment lookup is mocked.
import { beforeEach, describe, expect, it, vi } from "vitest"

const session = vi.hoisted(() => ({ current: null as unknown }))
vi.mock("@/lib/auth", () => ({ auth: vi.fn(async () => session.current) }))
vi.mock("@/lib/permissions/guard", () => ({ canAccessAdminPath: vi.fn(async () => true) }))
vi.mock("@/lib/audit/with-audit", () => ({ withAudit: (_cfg: unknown, handler: unknown) => handler }))
vi.mock("@/lib/ghl", () => ({ ghlDeleteContact: vi.fn(async () => undefined) }))
vi.mock("@/lib/db/team-members", () => ({ listAssignedClientIds: vi.fn(async () => ["client-a"]) }))
vi.mock("@/lib/db/users", () => ({
  getUserByEmail: vi.fn(async () => null),
  getUserById: vi.fn(async (id: string) => ({ id, email: `${id}@example.com` })),
  updateUser: vi.fn(async (id: string, u: Record<string, unknown>) => ({ id, ...u, password_hash: "x" })),
  deleteUser: vi.fn(async () => undefined),
}))

import { PATCH, DELETE } from "@/app/api/admin/clients/[id]/route"
import { updateUser, deleteUser } from "@/lib/db/users"

const OWNER = { id: "owner", role: "admin", permissions: {} }
const COACH = { id: "coach", role: "staff", permissions: { clients: true } }
const call = (handler: unknown, id: string, body?: object) =>
  (handler as (req: Request, ctx: { params: Promise<{ id: string }> }) => Promise<Response>)(
    new Request(`http://localhost/api/admin/clients/${id}`, {
      method: body ? "PATCH" : "DELETE",
      body: body ? JSON.stringify(body) : undefined,
    }),
    { params: Promise.resolve({ id }) },
  )
const EDIT = { firstName: "Coach", lastName: "Takeover", email: "coach@example.com" }

beforeEach(() => vi.clearAllMocks())

describe("PATCH /api/admin/clients/[id]", () => {
  it("refuses a teammate editing the OWNER's account: no takeover", async () => {
    session.current = { user: COACH }
    const res = await call(PATCH, "owner", EDIT)
    expect(res.status).toBe(403)
    expect(updateUser).not.toHaveBeenCalled()
  })

  it("refuses a teammate editing a client not assigned to them", async () => {
    session.current = { user: COACH }
    expect((await call(PATCH, "client-b", EDIT)).status).toBe(403)
    expect(updateUser).not.toHaveBeenCalled()
  })

  it("lets a teammate edit their own assigned client", async () => {
    session.current = { user: COACH }
    expect((await call(PATCH, "client-a", EDIT)).status).toBe(200)
    expect(updateUser).toHaveBeenCalledWith("client-a", expect.objectContaining({ email: "coach@example.com" }))
  })

  it("is unchanged for the owner", async () => {
    session.current = { user: OWNER }
    expect((await call(PATCH, "client-b", EDIT)).status).toBe(200)
  })
})

describe("DELETE /api/admin/clients/[id]", () => {
  it("refuses a teammate deleting the owner or an unassigned client", async () => {
    session.current = { user: COACH }
    expect((await call(DELETE, "owner")).status).toBe(403)
    expect((await call(DELETE, "client-b")).status).toBe(403)
    expect(deleteUser).not.toHaveBeenCalled()
  })

  it("lets a teammate delete their own assigned client, and the owner anyone but themselves", async () => {
    session.current = { user: COACH }
    expect((await call(DELETE, "client-a")).status).toBe(200)
    session.current = { user: OWNER }
    expect((await call(DELETE, "client-b")).status).toBe(200)
    expect((await call(DELETE, "owner")).status).toBe(400)
  })
})
