// @vitest-environment node
//
// The program builder page fetches more client data than its own props: the
// week panel loads every assignment on the program and edits them, the assign
// dialog and week panel PATCH/DELETE assignments, and "Copy from" lists every
// client on every program. After the owner's 2026-11-29 ruling a teammate must
// see and change only their assigned clients there too. The real
// canViewClient / resolveClientScope run; only data access is mocked.
import { beforeEach, describe, expect, it, vi } from "vitest"

const A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" // assigned to COACH
const B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" // not assigned to COACH

const session = vi.hoisted(() => ({ current: null as unknown }))
const data = vi.hoisted(() => ({
  assignments: {
    "as-a": { id: "as-a", user_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", program_id: "p1", status: "active" },
    "as-b": { id: "as-b", user_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", program_id: "p1", status: "active" },
  } as Record<string, { id: string; user_id: string; program_id: string; status: string }>,
  weekRows: {
    "wa-a": { id: "wa-a", assignment_id: "as-a", price_cents: 500 },
    "wa-b": { id: "wa-b", assignment_id: "as-b", price_cents: 500 },
  } as Record<string, { id: string; assignment_id: string; price_cents: number }>,
  userIdsAsked: [] as string[][],
}))

vi.mock("@/lib/auth", () => ({ auth: vi.fn(async () => session.current) }))
vi.mock("@/lib/permissions/guard", () => ({ canAccessAdminPath: vi.fn(async () => true) }))
vi.mock("@/lib/audit/with-audit", () => ({ withAudit: (_o: unknown, h: unknown) => h }))
vi.mock("@/lib/audit/record", () => ({ recordAudit: vi.fn() }))
vi.mock("@/lib/db/team-members", () => ({
  listAssignedClientIds: vi.fn(async () => ["aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"]),
}))
vi.mock("@/lib/db/assignments", () => ({
  getActiveAssignmentsForProgram: vi.fn(async () => Object.values(data.assignments)),
  getAssignmentById: vi.fn(async (id: string) => {
    if (!data.assignments[id]) throw new Error("not found")
    return data.assignments[id]
  }),
  updateAssignment: vi.fn(async (id: string) => ({ id })),
  deleteAssignment: vi.fn(async () => undefined),
}))
vi.mock("@/lib/db/week-access", () => ({
  getWeekAccessByAssignment: vi.fn(async () => []),
  getWeekAccess: vi.fn(
    async (assignmentId: string) => Object.values(data.weekRows).find((r) => r.assignment_id === assignmentId) ?? null,
  ),
  getWeekAccessById: vi.fn(async (id: string) => {
    if (!data.weekRows[id]) throw new Error("not found")
    return data.weekRows[id]
  }),
  createWeekAccess: vi.fn(async () => ({ id: "wa-new" })),
  updateWeekAccess: vi.fn(async (id: string) => ({ id })),
}))
// copy-sources reads through the service-role client directly.
vi.mock("@/lib/supabase", () => ({
  createServiceRoleClient: () => ({
    from: (table: string) => {
      const rows: Record<string, unknown[]> = {
        programs: [
          { id: "p1", name: "Back Build", duration_weeks: 4 },
          { id: "p2", name: "Speed Block", duration_weeks: 6 },
        ],
        program_assignments: [
          { program_id: "p1", user_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" },
          { program_id: "p2", user_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" },
        ],
        users: [
          { id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", first_name: "Ada", last_name: "Assigned" },
          { id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", first_name: "Bo", last_name: "Other" },
        ],
      }
      let result = rows[table]
      const chain: Record<string, unknown> = {
        select: () => chain,
        eq: () => chain,
        order: () => chain,
        in: (_col: string, ids: string[]) => {
          data.userIdsAsked.push(ids)
          result = (result as { id: string }[]).filter((r) => ids.includes(r.id))
          return chain
        },
        then: (resolve: (v: unknown) => unknown) => resolve({ data: result, error: null }),
      }
      return chain
    },
  }),
}))

import * as weekAccess from "@/app/api/admin/programs/[id]/week-access/route"
import * as assignment from "@/app/api/admin/assignments/[id]/route"
import { GET as copySources } from "@/app/api/admin/programs/copy-sources/route"
import { updateAssignment, deleteAssignment } from "@/lib/db/assignments"
import { updateWeekAccess, createWeekAccess } from "@/lib/db/week-access"

const OWNER = { id: "owner", role: "admin", permissions: {} }
const COACH = { id: "coach", role: "staff", permissions: { clients: true, programs: true } }
const as = (user: object) => {
  session.current = { user }
}
type Handler = (req: Request, ctx: { params: Promise<Record<string, string>> }) => Promise<Response>
const call = (h: unknown, params: Record<string, string>, method: string, body?: object, url = "http://localhost/x") =>
  (h as Handler)(new Request(url, { method, body: body ? JSON.stringify(body) : undefined }), {
    params: Promise.resolve(params),
  })

beforeEach(() => {
  vi.clearAllMocks()
  data.userIdsAsked = []
})

describe("GET /api/admin/programs/[id]/week-access", () => {
  it("returns only the coach's clients' assignments", async () => {
    as(COACH)
    const body = await (await call(weekAccess.GET, { id: "p1" }, "GET")).json()
    expect(body.assignments.map((a: { user_id: string }) => a.user_id)).toEqual([A])
    expect(Object.keys(body.accessByAssignment)).toEqual(["as-a"])
  })

  it("returns every assignment for the owner", async () => {
    as(OWNER)
    const body = await (await call(weekAccess.GET, { id: "p1" }, "GET")).json()
    expect(body.assignments).toHaveLength(2)
  })
})

describe("POST /api/admin/programs/[id]/week-access", () => {
  const post = (assignmentId: string, action: string, programId = "p1") =>
    call(weekAccess.POST, { id: programId }, "POST", { assignmentId, weekNumber: 2, action, visibility: "shown" })

  it("lets the coach change his own client's weeks", async () => {
    as(COACH)
    expect((await post("as-a", "grant_free")).status).toBe(200)
  })

  it("refuses every action on another client's assignment, and writes nothing", async () => {
    as(COACH)
    for (const action of ["grant_free", "mark_paid", "set_visibility"]) {
      expect((await post("as-b", action)).status).toBe(403)
    }
    expect(updateWeekAccess).not.toHaveBeenCalled()
    expect(createWeekAccess).not.toHaveBeenCalled()
  })

  it("refuses an assignment from another program for every action", async () => {
    as(OWNER)
    expect((await post("as-a", "grant_free", "p2")).status).toBe(404)
    expect((await post("as-a", "mark_paid", "p2")).status).toBe(404)
    expect(updateWeekAccess).not.toHaveBeenCalled()
  })

  it("is unchanged for the owner", async () => {
    as(OWNER)
    expect((await post("as-b", "grant_free")).status).toBe(200)
  })
})

describe("PUT /api/admin/programs/[id]/week-access", () => {
  const put = (weekAccessId: string) =>
    call(weekAccess.PUT, { id: "p1" }, "PUT", { weekAccessId, access_type: "included" })

  it("refuses another client's week row, and writes nothing", async () => {
    as(COACH)
    expect((await put("wa-b")).status).toBe(403)
    expect(updateWeekAccess).not.toHaveBeenCalled()
  })

  it("lets the coach and the owner change rows they may see", async () => {
    as(COACH)
    expect((await put("wa-a")).status).toBe(200)
    as(OWNER)
    expect((await put("wa-b")).status).toBe(200)
  })
})

describe("PATCH/DELETE /api/admin/assignments/[id]", () => {
  it("refuses the coach changing or removing another client's assignment", async () => {
    as(COACH)
    expect((await call(assignment.PATCH, { id: "as-b" }, "PATCH", { status: "cancelled" })).status).toBe(403)
    expect((await call(assignment.DELETE, { id: "as-b" }, "DELETE")).status).toBe(403)
    expect(updateAssignment).not.toHaveBeenCalled()
    expect(deleteAssignment).not.toHaveBeenCalled()
  })

  it("lets the coach change his own client's assignment", async () => {
    as(COACH)
    expect((await call(assignment.PATCH, { id: "as-a" }, "PATCH", { status: "paused" })).status).toBe(200)
    expect((await call(assignment.DELETE, { id: "as-a" }, "DELETE")).status).toBe(200)
  })

  it("is unchanged for the owner", async () => {
    as(OWNER)
    expect((await call(assignment.PATCH, { id: "as-b" }, "PATCH", { status: "paused" })).status).toBe(200)
    expect((await call(assignment.DELETE, { id: "as-b" }, "DELETE")).status).toBe(200)
  })
})

describe("GET /api/admin/programs/copy-sources", () => {
  const sources = async () => (await (await copySources(new Request("http://localhost/x"))).json()).sources

  it("names only the coach's own clients, and never looks the others up", async () => {
    as(COACH)
    const list = await sources()
    expect(list.find((s: { programId: string }) => s.programId === "p1").assignees).toEqual([
      { id: A, name: "Ada Assigned" },
    ])
    expect(list.find((s: { programId: string }) => s.programId === "p2").assignees).toEqual([])
    expect(data.userIdsAsked).toEqual([[A]])
  })

  it("names everyone for the owner", async () => {
    as(OWNER)
    const list = await sources()
    expect(list.find((s: { programId: string }) => s.programId === "p2").assignees).toEqual([
      { id: B, name: "Bo Other" },
    ])
  })
})
