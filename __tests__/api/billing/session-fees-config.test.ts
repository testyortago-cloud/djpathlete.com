import { describe, it, expect, vi, beforeEach } from "vitest"

const authMock = vi.fn()
const canAccessAdminPathMock = vi.fn()
const getSettingMock = vi.fn()
const setSettingMock = vi.fn()
const listChargesMock = vi.fn()

vi.mock("@/lib/auth", () => ({ auth: () => authMock() }))
vi.mock("@/lib/permissions/guard", () => ({
  canAccessAdminPath: (...a: unknown[]) => canAccessAdminPathMock(...a),
}))
vi.mock("@/lib/db/system-settings", () => ({
  getSetting: (...a: unknown[]) => getSettingMock(...a),
  setSetting: (...a: unknown[]) => setSettingMock(...a),
}))
vi.mock("@/lib/db/session-fee-charges", () => ({ listFeeCharges: (...a: unknown[]) => listChargesMock(...a) }))

import { GET, POST } from "@/app/api/admin/sessions/fees/route"

const req = (b: Record<string, unknown>) =>
  new Request("http://x/api/admin/sessions/fees", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(b) })

const VALID = { noShowFeeCents: 2000, lateCancelFeeCents: 1500, cancelWindowHours: 24 }
const STAFF = { id: "staff-1", role: "staff", permissions: { commerce: "edit" } }

beforeEach(() => {
  vi.clearAllMocks()
  authMock.mockResolvedValue({ user: { id: "coach-1", role: "admin" } })
  canAccessAdminPathMock.mockResolvedValue(true)
  getSettingMock.mockImplementation(async (_k: string, fallback: number) => fallback)
  listChargesMock.mockResolvedValue([])
  setSettingMock.mockResolvedValue({})
})

describe("GET /api/admin/sessions/fees", () => {
  it("403 when the registry guard refuses (e.g. a client)", async () => {
    authMock.mockResolvedValue({ user: { id: "u", role: "client" } })
    canAccessAdminPathMock.mockResolvedValue(false)
    expect((await GET()).status).toBe(403)
  })

  it("403 with no session, without consulting the guard", async () => {
    authMock.mockResolvedValue(null)
    expect((await GET()).status).toBe(403)
    expect(canAccessAdminPathMock).not.toHaveBeenCalled()
  })

  it("returns config + charges", async () => {
    const res = await GET()
    expect(res.status).toBe(200)
    const json = await res.json()
    expect(json.config).toMatchObject({ noShowFeeCents: 0, cancelWindowHours: 12 })
    expect(json.charges).toEqual([])
  })

  it("lets staff in when the registry grants the path (commerce)", async () => {
    authMock.mockResolvedValue({ user: STAFF })
    const res = await GET()
    expect(res.status).toBe(200)
    expect(canAccessAdminPathMock).toHaveBeenCalledWith(STAFF)
  })

  it("403 for staff the registry refuses", async () => {
    authMock.mockResolvedValue({ user: STAFF })
    canAccessAdminPathMock.mockResolvedValue(false)
    expect((await GET()).status).toBe(403)
    expect(listChargesMock).not.toHaveBeenCalled()
  })
})

describe("POST /api/admin/sessions/fees", () => {
  it("persists the three settings", async () => {
    const res = await POST(req(VALID))
    expect(res.status).toBe(200)
    expect(setSettingMock).toHaveBeenCalledWith("no_show_fee_cents", 2000, "coach-1")
    expect(setSettingMock).toHaveBeenCalledWith("cancel_window_hours", 24, "coach-1")
  })

  it("400 on invalid config", async () => {
    expect((await POST(req({ noShowFeeCents: -5, lateCancelFeeCents: 0, cancelWindowHours: 12 }))).status).toBe(400)
  })

  it("lets granted staff save, stamped with their own id", async () => {
    authMock.mockResolvedValue({ user: STAFF })
    const res = await POST(req(VALID))
    expect(res.status).toBe(200)
    expect(setSettingMock).toHaveBeenCalledWith("no_show_fee_cents", 2000, "staff-1")
  })

  it("403 for staff the registry refuses, and writes nothing", async () => {
    authMock.mockResolvedValue({ user: STAFF })
    canAccessAdminPathMock.mockResolvedValue(false)
    expect((await POST(req(VALID))).status).toBe(403)
    expect(setSettingMock).not.toHaveBeenCalled()
  })
})
