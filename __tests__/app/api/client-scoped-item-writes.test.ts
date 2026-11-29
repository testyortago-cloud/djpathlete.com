// @vitest-environment node
//
// __tests__/app/api/client-scoped-item-writes.test.ts
//
// Item routes (by row id) whose guard is "the athlete themselves, or anyone
// canViewClient allows". They used to be "admin or the athlete themselves", so
// staff holding `clients` were refused on their own assigned athlete's rows.
//
// The REAL canViewClient / resolveClientScope run. Only the session, the
// assignment lookup and the DAL are faked. Every row belongs to client-a.

import { describe, it, expect, vi, beforeEach } from "vitest"

vi.mock("@/lib/auth", () => ({ auth: vi.fn() }))
vi.mock("@/lib/db/team-members", () => ({ listAssignedClientIds: vi.fn() }))
vi.mock("@/lib/audit/record", () => ({ recordAudit: vi.fn() }))
vi.mock("@/lib/supabase", () => ({ createServiceRoleClient: vi.fn() }))
vi.mock("@/lib/coach-intel/run-evaluation", () => ({ runEvaluation: vi.fn(async () => undefined) }))
// KNOWN PRE-EXISTING BUG, not under test here: `injuryFormSchema.partial()` and
// `performanceTestFormSchema.partial()` THROW in Zod 4 ("cannot be used on object
// schemas containing refinements"), so both PATCH handlers 500 for everyone before
// they reach the guard's DAL write. Those two schemas are swapped for a permissive
// stand-in so the guard can be exercised; delete this when the routes are fixed.
vi.mock("@/lib/validators/injury", async (orig) => {
  const { z } = await import("zod")
  return { ...(await orig<object>()), injuryFormSchema: { partial: () => z.object({}).passthrough() } }
})
vi.mock("@/lib/validators/performance-test", async (orig) => {
  const { z } = await import("zod")
  return { ...(await orig<object>()), performanceTestFormSchema: { partial: () => z.object({}).passthrough() } }
})
vi.mock("@/lib/db/injuries", () => ({
  getById: vi.fn(),
  update: vi.fn(async () => ({ id: "row-1" })),
  resolve: vi.fn(async () => ({ id: "row-1" })),
  addMilestone: vi.fn(async () => ({ id: "row-1" })),
  completeMilestone: vi.fn(async () => ({ id: "row-1" })),
}))
vi.mock("@/lib/db/training-sessions", () => ({
  getById: vi.fn(),
  update: vi.fn(async () => ({ id: "row-1", date: "2026-11-01", session_type: "gym" })),
  deleteOne: vi.fn(async () => undefined),
}))
vi.mock("@/lib/db/performance-tests", () => ({
  getById: vi.fn(),
  update: vi.fn(async () => ({ id: "row-1" })),
  deleteTest: vi.fn(async () => undefined),
}))

import { auth } from "@/lib/auth"
import { listAssignedClientIds } from "@/lib/db/team-members"
import * as injuries from "@/lib/db/injuries"
import * as sessions from "@/lib/db/training-sessions"
import * as tests from "@/lib/db/performance-tests"
import { GET as injuryGET, PATCH as injuryPATCH } from "@/app/api/injuries/[id]/route"
import { POST as milestonePOST } from "@/app/api/injuries/[id]/milestones/route"
import { PATCH as milestonePATCH } from "@/app/api/injuries/[id]/milestones/[index]/route"
import { PATCH as sessionPATCH, DELETE as sessionDELETE } from "@/app/api/training-sessions/[id]/route"
import { PATCH as testPATCH, DELETE as testDELETE } from "@/app/api/performance-tests/[id]/route"

type Session = { user: { id: string; role: string; permissions?: Record<string, unknown> } }

const owner: Session = { user: { id: "owner", role: "admin" } }
/** Holds `clients`, assigned to client-a only. */
const assignedCoach: Session = { user: { id: "coach", role: "staff", permissions: { clients: true } } }
/** Holds `clients`, but client-a is not assigned to them. */
const otherCoach: Session = { user: { id: "coach-2", role: "staff", permissions: { clients: true } } }
const athlete: Session = { user: { id: "client-a", role: "client" } }
const otherAthlete: Session = { user: { id: "client-b", role: "client" } }

const as = (s: Session) => vi.mocked(auth).mockResolvedValue(s as never)

const req = (body?: unknown, method = "PATCH") =>
  new Request("http://localhost/api/x", {
    method,
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  })

const ctx = { params: Promise.resolve({ id: "row-1", index: "0" }) }

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(listAssignedClientIds).mockImplementation(async (staffId: string) =>
    staffId === "coach" ? ["client-a"] : [],
  )
  const row = { id: "row-1", client_user_id: "client-a", body_region: "knee", status: "active" }
  vi.mocked(injuries.getById).mockResolvedValue(row as never)
  vi.mocked(sessions.getById).mockResolvedValue(row as never)
  vi.mocked(tests.getById).mockResolvedValue(row as never)
})

const milestone = { name: "Jog", target_date: null, completed_date: null, notes: null }

// `read` is the DAL call that proves the handler got past the guard.
const routes = [
  {
    name: "GET /api/injuries/[id]",
    read: injuries.getById,
    writes: false,
    call: () => injuryGET(req(undefined, "GET"), ctx),
  },
  {
    name: "PATCH /api/injuries/[id]",
    read: injuries.update,
    writes: true,
    call: () => injuryPATCH(req({ injury_type: "strain" }), ctx),
  },
  {
    name: "PATCH /api/injuries/[id] (resolve)",
    read: injuries.resolve,
    writes: true,
    call: () => injuryPATCH(req({ action: "resolve", date_resolved: "2026-11-02" }), ctx),
  },
  {
    name: "POST /api/injuries/[id]/milestones",
    read: injuries.addMilestone,
    writes: true,
    call: () => milestonePOST(req(milestone, "POST"), ctx),
  },
  {
    name: "PATCH /api/injuries/[id]/milestones/[index]",
    read: injuries.completeMilestone,
    writes: true,
    call: () => milestonePATCH(req({ completed_date: "2026-11-02" }), ctx),
  },
  {
    name: "PATCH /api/training-sessions/[id]",
    read: sessions.update,
    writes: true,
    call: () => sessionPATCH(req({ rpe: 7 }), ctx),
  },
  {
    name: "DELETE /api/training-sessions/[id]",
    read: sessions.deleteOne,
    writes: true,
    call: () => sessionDELETE(req(undefined, "DELETE"), ctx),
  },
  {
    name: "PATCH /api/performance-tests/[id]",
    read: tests.update,
    writes: true,
    call: () => testPATCH(req({ result_value: 41 }), ctx),
  },
  {
    name: "DELETE /api/performance-tests/[id]",
    read: tests.deleteTest,
    writes: true,
    call: () => testDELETE(req(undefined, "DELETE"), ctx),
  },
]

describe.each(routes)("$name", ({ call, read }) => {
  it("the athlete acting on their own row succeeds", async () => {
    as(athlete)
    expect((await call()).status).toBe(200)
    expect(read).toHaveBeenCalled()
  })

  it("staff with clients, client assigned: succeeds and the DAL is called", async () => {
    as(assignedCoach)
    expect((await call()).status).toBe(200)
    expect(read).toHaveBeenCalled()
  })

  it("staff with clients, client NOT assigned: 403 and the DAL is not called", async () => {
    as(otherCoach)
    expect((await call()).status).toBe(403)
    if (read !== injuries.getById) expect(read).not.toHaveBeenCalled()
  })

  it("admin succeeds", async () => {
    as(owner)
    expect((await call()).status).toBe(200)
    expect(read).toHaveBeenCalled()
  })

  it("a different athlete gets 403 and the DAL is not called", async () => {
    as(otherAthlete)
    expect((await call()).status).toBe(403)
    if (read !== injuries.getById) expect(read).not.toHaveBeenCalled()
  })
})
