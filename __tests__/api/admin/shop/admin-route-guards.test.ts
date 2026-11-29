import { describe, it, expect, vi, beforeEach, type Mock } from "vitest"

/**
 * Every /api/admin/shop handler that used `requireAdmin()` (a 307 redirect in a
 * route handler, owner-only) now asks the permission registry instead, so staff
 * holding `commerce` get in — matching the proxy. One table, three actors each.
 */

const authMock = vi.fn()
const canAccessAdminPathMock = vi.fn()
const recordAuditMock = vi.fn()

const extendDownloadAccess = vi.fn()
const bumpMaxDownloads = vi.fn()
const revokeDownload = vi.fn()
const listLeads = vi.fn()
const getLead = vi.fn()
const markLeadFailed = vi.fn()
const markLeadSynced = vi.fn()
const addContactToAudience = vi.fn()
const getProductById = vi.fn()
const createAffiliateProduct = vi.fn()
const createDigitalProduct = vi.fn()
const attachFileToProduct = vi.fn()
const updateProductFile = vi.fn()
const deleteProductFile = vi.fn()

vi.mock("@/lib/auth", () => ({ auth: () => authMock() }))
vi.mock("@/lib/permissions/guard", () => ({
  canAccessAdminPath: (...a: unknown[]) => canAccessAdminPathMock(...a),
}))
vi.mock("@/lib/audit/record", () => ({ recordAudit: (...a: unknown[]) => recordAuditMock(...a) }))
vi.mock("@/lib/db/shop-order-downloads", () => ({
  extendDownloadAccess: (...a: unknown[]) => extendDownloadAccess(...a),
  bumpMaxDownloads: (...a: unknown[]) => bumpMaxDownloads(...a),
  revokeDownload: (...a: unknown[]) => revokeDownload(...a),
}))
vi.mock("@/lib/db/shop-leads", () => ({
  listLeads: (...a: unknown[]) => listLeads(...a),
  getLead: (...a: unknown[]) => getLead(...a),
  markLeadFailed: (...a: unknown[]) => markLeadFailed(...a),
  markLeadSynced: (...a: unknown[]) => markLeadSynced(...a),
}))
vi.mock("@/lib/shop/resend-audience", () => ({
  addContactToAudience: (...a: unknown[]) => addContactToAudience(...a),
}))
vi.mock("@/lib/db/shop-products", () => ({
  getProductById: (...a: unknown[]) => getProductById(...a),
  createAffiliateProduct: (...a: unknown[]) => createAffiliateProduct(...a),
  createDigitalProduct: (...a: unknown[]) => createDigitalProduct(...a),
}))
vi.mock("@/lib/db/shop-product-files", () => ({
  attachFileToProduct: (...a: unknown[]) => attachFileToProduct(...a),
  updateProductFile: (...a: unknown[]) => updateProductFile(...a),
  deleteProductFile: (...a: unknown[]) => deleteProductFile(...a),
}))

import { POST as extendPOST } from "@/app/api/admin/shop/downloads/[id]/extend/route"
import { POST as maxPOST } from "@/app/api/admin/shop/downloads/[id]/max/route"
import { POST as revokePOST } from "@/app/api/admin/shop/downloads/[id]/revoke/route"
import { GET as leadsExportGET } from "@/app/api/admin/shop/leads/export/route"
import { POST as leadRetryPOST } from "@/app/api/admin/shop/leads/[id]/retry/route"
import { POST as affiliatePOST } from "@/app/api/admin/shop/products/affiliate/route"
import { POST as digitalPOST } from "@/app/api/admin/shop/products/digital/route"
import { POST as filesPOST } from "@/app/api/admin/shop/products/[id]/files/route"
import { PATCH as filePATCH, DELETE as fileDELETE } from "@/app/api/admin/shop/products/[id]/files/[fileId]/route"

const ADMIN = { id: "coach-1", role: "admin" }
const STAFF = { id: "staff-1", role: "staff", permissions: { commerce: "edit" } }

function req(path: string, method: string, body?: unknown): Request {
  return new Request(`http://x${path}`, {
    method,
    headers: { "content-type": "application/json" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
}
const params = <T extends Record<string, string>>(p: T) => ({ params: Promise.resolve(p) })

interface Case {
  name: string
  call: () => Promise<Response>
  /** The DAL call that must happen when allowed and must NOT happen when refused. */
  effect: Mock
}

const CASES: Case[] = [
  {
    name: "POST downloads/[id]/extend",
    call: () =>
      extendPOST(
        req("/api/admin/shop/downloads/d1/extend", "POST", { expires_at: "2026-12-31T00:00:00.000Z" }),
        params({ id: "d1" }),
      ),
    effect: extendDownloadAccess,
  },
  {
    name: "POST downloads/[id]/max",
    call: () => maxPOST(req("/api/admin/shop/downloads/d1/max", "POST", { max: 5 }), params({ id: "d1" })),
    effect: bumpMaxDownloads,
  },
  {
    name: "POST downloads/[id]/revoke",
    call: () => revokePOST(req("/api/admin/shop/downloads/d1/revoke", "POST"), params({ id: "d1" })),
    effect: revokeDownload,
  },
  {
    name: "GET leads/export",
    call: () => leadsExportGET(req("/api/admin/shop/leads/export", "GET")),
    effect: listLeads,
  },
  {
    name: "POST leads/[id]/retry",
    call: () => leadRetryPOST(req("/api/admin/shop/leads/l1/retry", "POST"), params({ id: "l1" })),
    effect: getLead,
  },
  {
    name: "POST products/affiliate",
    call: () =>
      affiliatePOST(
        req("/api/admin/shop/products/affiliate", "POST", {
          name: "Bands",
          slug: "bands",
          thumbnail_url: "https://x.test/i.jpg",
          affiliate_url: "https://www.amazon.com/dp/B000000001",
        }),
        params({}),
      ),
    effect: createAffiliateProduct,
  },
  {
    name: "POST products/digital",
    call: () =>
      digitalPOST(
        req("/api/admin/shop/products/digital", "POST", { name: "Guide", slug: "guide", digital_is_free: true }),
        params({}),
      ),
    effect: createDigitalProduct,
  },
  {
    name: "POST products/[id]/files",
    call: () =>
      filesPOST(
        req("/api/admin/shop/products/p1/files", "POST", {
          file_name: "a.pdf",
          display_name: "A",
          storage_path: "shop-downloads/x/a.pdf",
          file_size_bytes: 10,
          mime_type: "application/pdf",
        }),
        params({ id: "p1" }),
      ),
    effect: attachFileToProduct,
  },
  {
    name: "PATCH products/[id]/files/[fileId]",
    call: () =>
      filePATCH(
        req("/api/admin/shop/products/p1/files/f1", "PATCH", { display_name: "B", sort_order: 1 }),
        params({ id: "p1", fileId: "f1" }),
      ),
    effect: updateProductFile,
  },
  {
    name: "DELETE products/[id]/files/[fileId]",
    call: () => fileDELETE(req("/api/admin/shop/products/p1/files/f1", "DELETE"), params({ id: "p1", fileId: "f1" })),
    effect: deleteProductFile,
  },
]

beforeEach(() => {
  vi.clearAllMocks()
  canAccessAdminPathMock.mockResolvedValue(true)
  extendDownloadAccess.mockResolvedValue(undefined)
  bumpMaxDownloads.mockResolvedValue(undefined)
  revokeDownload.mockResolvedValue(undefined)
  listLeads.mockResolvedValue([])
  getLead.mockResolvedValue({ id: "l1", product_id: "p1", email: "a@b.test" })
  getProductById.mockResolvedValue({ id: "p1", slug: "guide" })
  addContactToAudience.mockResolvedValue("contact-1")
  markLeadSynced.mockResolvedValue(undefined)
  createAffiliateProduct.mockResolvedValue({ id: "p2", slug: "bands" })
  createDigitalProduct.mockResolvedValue({ id: "p3", slug: "guide" })
  attachFileToProduct.mockResolvedValue({ id: "f1" })
  updateProductFile.mockResolvedValue(undefined)
  deleteProductFile.mockResolvedValue(undefined)
})

describe.each(CASES)("/api/admin/shop $name", ({ call, effect }) => {
  it("admin is allowed", async () => {
    authMock.mockResolvedValue({ user: ADMIN })
    expect((await call()).status).toBe(200)
    expect(effect).toHaveBeenCalled()
  })

  it("staff the registry grants are allowed", async () => {
    authMock.mockResolvedValue({ user: STAFF })
    expect((await call()).status).toBe(200)
    expect(effect).toHaveBeenCalled()
    // No request argument: the proxy covers /api/admin/*, so the guard reads its path stamp.
    expect(canAccessAdminPathMock).toHaveBeenCalledWith(STAFF)
  })

  it("staff the registry refuses get 403 (not a redirect) and nothing runs", async () => {
    authMock.mockResolvedValue({ user: STAFF })
    canAccessAdminPathMock.mockResolvedValue(false)
    const res = await call()
    expect(res.status).toBe(403)
    expect(await res.json()).toEqual({ error: "Forbidden" })
    expect(effect).not.toHaveBeenCalled()
  })

  it("no session gets 403 without consulting the guard", async () => {
    authMock.mockResolvedValue(null)
    expect((await call()).status).toBe(403)
    expect(canAccessAdminPathMock).not.toHaveBeenCalled()
    expect(effect).not.toHaveBeenCalled()
  })
})

describe("audited product creation", () => {
  it("records a refused staff create as denied, not as a thrown failure", async () => {
    authMock.mockResolvedValue({ user: STAFF })
    canAccessAdminPathMock.mockResolvedValue(false)
    await CASES.find((c) => c.name === "POST products/digital")!.call()
    expect(recordAuditMock).toHaveBeenCalledWith(
      expect.objectContaining({ action: "shop.product_created", outcome: "denied" }),
    )
  })
})
