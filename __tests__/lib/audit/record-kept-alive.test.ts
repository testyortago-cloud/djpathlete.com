// @vitest-environment node
// On Vercel the instance is frozen once the answer is sent. A row whose write was only started came minutes late, or not
// at all (27 December 2026). recordAudit gives the write to after(), which keeps the instance awake until it is done.
import { beforeEach, describe, expect, it, vi } from "vitest"

const after = vi.fn()
const insertAuditLog = vi.fn()
vi.mock("next/server", async (original) => ({
  ...(await original<typeof import("next/server")>()),
  after: (task: unknown) => after(task),
}))
vi.mock("@/lib/auth", () => ({ auth: vi.fn(async () => null) }))
vi.mock("@/lib/db/audit-logs", () => ({ insertAuditLog: (row: unknown) => insertAuditLog(row) }))

import { recordAudit } from "@/lib/audit/record"
import { withAudit } from "@/lib/audit/with-audit"

const EVENT = { action: "study.area_added", category: "admin_write" } as const

beforeEach(() => {
  after.mockReset()
  insertAuditLog.mockReset().mockResolvedValue(undefined)
})

describe("recordAudit", () => {
  it("keeps the instance awake until the row is written, not only until the answer is sent", async () => {
    let written = () => {}
    insertAuditLog.mockReturnValue(new Promise<void>((resolve) => (written = resolve)))
    const answer = await withAudit(EVENT, async () => Response.json({ ok: true }))(new Request("https://x.test/a"), {
      params: Promise.resolve({}),
    })
    expect(answer.status).toBe(200) // the answer does not wait for the row

    expect(after).toHaveBeenCalledTimes(1)
    let settled = false
    const kept = (after.mock.calls[0][0] as Promise<void>).then(() => (settled = true))
    await vi.waitFor(() => expect(insertAuditLog).toHaveBeenCalledTimes(1))
    await new Promise((r) => setTimeout(r, 20))
    expect(settled).toBe(false)
    written()
    await kept
  })

  it("still writes the row outside a request, where after() throws: a script, a job", async () => {
    after.mockImplementation(() => {
      throw new Error("`after` was called outside a request scope.")
    })
    await expect(recordAudit(EVENT)).resolves.toBeUndefined()
    expect(insertAuditLog).toHaveBeenCalledWith(expect.objectContaining({ action: "study.area_added" }))
  })

  it("a row that cannot be written breaks neither the answer nor after()", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {})
    insertAuditLog.mockRejectedValue(new Error("no database"))
    await expect(recordAudit(EVENT)).resolves.toBeUndefined()
    await expect(after.mock.calls[0][0]).resolves.toBeUndefined()
    expect(warn).toHaveBeenCalledTimes(1)
    warn.mockRestore()
  })
})
