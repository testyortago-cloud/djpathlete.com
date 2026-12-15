// Shared scaffolding for the Study route tests. The guard mock is the REAL registry check (pure), so a client or
// a staff member without `study` is refused for the right reason and only a request path under /api/admin/study
// reaches a handler.
import { vi, it, expect, type Mock } from "vitest"
import { canAccessPath } from "@/lib/permissions/registry"

export const authMock = vi.fn()
export const resolveTenantMock = vi.fn()
export const recordAuditMock = vi.fn()

export class NoAccessibleBusinessError extends Error {}

export const authModule = () => ({ auth: () => authMock() })
export const recordModule = () => ({ recordAudit: (...a: unknown[]) => recordAuditMock(...a) })
export const tenantModule = () => ({
  resolveAdminTenantForRequest: (...a: unknown[]) => resolveTenantMock(...a),
  NoAccessibleBusinessError,
})
export const guardModule = () => ({
  canAccessAdminPath: async (user: Parameters<typeof canAccessPath>[0], request?: { url: string; method?: string }) =>
    canAccessPath(user, new URL(request!.url).pathname, request?.method),
})

export const BIZ = "22222222-2222-2222-2222-222222222222"
export const ID = "00000000-0000-0000-0000-0000000000a1"
export const ID2 = "00000000-0000-0000-0000-0000000000a2"
export const COURSE = "00000000-0000-0000-0000-0000000000c1"
export const USER_ID = "00000000-0000-0000-0000-000000000001"

export const ADMIN = { user: { id: USER_ID, role: "admin", permissions: {} } }
export const CLIENT = { user: { id: "client-1", role: "client", permissions: {} } }
export const STAFF_NO_STUDY = { user: { id: "staff-1", role: "staff", permissions: { contacts: true } } }
export const STAFF_STUDY = { user: { id: "staff-2", role: "staff", permissions: { study: true } } }

export function resetStudyRoute() {
  vi.resetAllMocks()
  authMock.mockResolvedValue(ADMIN)
  resolveTenantMock.mockResolvedValue({ businessId: BIZ, choices: [], isOperator: false })
  recordAuditMock.mockResolvedValue(undefined)
}

export function req(method: string, path: string, body?: unknown): Request {
  return new Request(`https://www.darrenjpaul.com/api/admin/study${path}`, {
    method,
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
}

export const params = (p: Record<string, string> = {}) => ({ params: Promise.resolve(p) })

/** The four ways in that must be refused, with no data layer call made. */
export function expectGuards(call: () => Promise<Response>, dal: Mock[]) {
  const untouched = () => dal.forEach((m) => expect(m).not.toHaveBeenCalled())
  it("401s with no session", async () => {
    authMock.mockResolvedValue(null)
    expect((await call()).status).toBe(401)
    untouched()
  })
  it("403s a client", async () => {
    authMock.mockResolvedValue(CLIENT)
    expect((await call()).status).toBe(403)
    untouched()
  })
  it("403s staff without the study permission", async () => {
    authMock.mockResolvedValue(STAFF_NO_STUDY)
    expect((await call()).status).toBe(403)
    untouched()
  })
  it("403s when the caller resolves to no business", async () => {
    resolveTenantMock.mockRejectedValue(new NoAccessibleBusinessError())
    expect((await call()).status).toBe(403)
    untouched()
  })
}

/** The audit row for `action`, or undefined. */
export const auditFor = (action: string) => recordAuditMock.mock.calls.map((c) => c[0]).find((a) => a.action === action)
