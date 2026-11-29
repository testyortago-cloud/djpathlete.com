import { beforeEach, describe, expect, it, vi } from "vitest"
import { POST } from "@/app/api/uploads/shop-pdf/route"

const authMock = vi.fn()
const canAccessAdminPathMock = vi.fn()
const saveMock = vi.fn()

vi.mock("@/lib/auth", () => ({ auth: () => authMock() }))
vi.mock("@/lib/permissions/guard", () => ({
  canAccessAdminPath: (...a: unknown[]) => canAccessAdminPathMock(...a),
}))
vi.mock("@/lib/firebase-admin", () => ({
  getPrivateBucket: () => ({
    file: () => ({ save: (...a: unknown[]) => saveMock(...a) }),
  }),
}))

const ADMIN = { id: "u1", role: "admin" }
const STAFF = { id: "staff-1", role: "staff", permissions: { commerce: "edit" } }

beforeEach(() => {
  vi.clearAllMocks()
  authMock.mockResolvedValue({ user: ADMIN })
  canAccessAdminPathMock.mockResolvedValue(true)
  saveMock.mockResolvedValue(undefined)
})

/**
 * Pass a fake request whose formData() returns a controlled file. This unit-tests
 * the route's validation/branching directly and avoids the jsdom-File ↔ undici
 * multipart round-trip (which loses the filename and can't fake a >500MB size).
 */
function reqWithFile(file: {
  name: string
  type: string
  size: number
}): Request {
  const fakeFile = {
    ...file,
    arrayBuffer: async () => new ArrayBuffer(0),
  }
  return {
    url: "http://x/api/uploads/shop-pdf",
    method: "POST",
    formData: async () => ({ get: (k: string) => (k === "file" ? fakeFile : null) }),
  } as unknown as Request
}

const PDF = { name: "workbook.pdf", type: "application/pdf", size: 1000 }

describe("POST /api/uploads/shop-pdf", () => {
  it("uploads the file and returns its storage path", async () => {
    const res = await POST(reqWithFile(PDF))
    expect(res.status).toBe(200)
    const body = await res.json()
    expect(body.file_name).toBe("workbook.pdf")
    expect(body.storage_path).toMatch(/^shop-downloads\/.*workbook\.pdf$/)
  })

  it("rejects an oversize file (413)", async () => {
    const res = await POST(reqWithFile({ name: "big.pdf", type: "application/pdf", size: 600 * 1024 * 1024 }))
    expect(res.status).toBe(413)
  })

  it("rejects an unsupported mime type (415)", async () => {
    const res = await POST(reqWithFile({ name: "x.exe", type: "application/x-msdownload", size: 10 }))
    expect(res.status).toBe(415)
  })

  it("lets staff upload when the registry grants this route's own path", async () => {
    authMock.mockResolvedValue({ user: STAFF })
    const request = reqWithFile(PDF)
    const res = await POST(request)
    expect(res.status).toBe(200)
    // /api/uploads is outside the proxy, so the guard must be handed the request
    // (its own path) rather than reading a proxy stamp that is never set.
    expect(canAccessAdminPathMock).toHaveBeenCalledWith(STAFF, request)
  })

  it("answers 403 (not a redirect) for staff the registry refuses, and stores nothing", async () => {
    authMock.mockResolvedValue({ user: STAFF })
    canAccessAdminPathMock.mockResolvedValue(false)
    const res = await POST(reqWithFile(PDF))
    expect(res.status).toBe(403)
    expect(await res.json()).toEqual({ error: "Forbidden" })
    expect(saveMock).not.toHaveBeenCalled()
  })

  it("answers 403 with no session, without consulting the guard", async () => {
    authMock.mockResolvedValue(null)
    const res = await POST(reqWithFile(PDF))
    expect(res.status).toBe(403)
    expect(canAccessAdminPathMock).not.toHaveBeenCalled()
  })
})
