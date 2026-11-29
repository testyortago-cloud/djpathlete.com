// @vitest-environment node
//
// __tests__/app/api/client-scoped-writes.test.ts
//
// Routes that file data for a client, opened to staff holding `clients`.
//
// None of these sit under /api/admin, so the proxy never gates them; each
// route's own check is the whole guard. The four create routes used to pick
// the target as `role === "admin" && body.client_user_id ? it : session.user.id`,
// so a staff member logging a test for their athlete got a 200 and the row was
// saved under the STAFF member's own id. Now a foreign client_user_id is used
// only when canViewClient allows it, and refused (403) otherwise.
//
// The REAL canViewClient / resolveClientScope run here. Only the session, the
// assignment lookup and the writes are faked.

import { describe, it, expect, vi, beforeEach } from "vitest"

vi.mock("@/lib/auth", () => ({ auth: vi.fn() }))
vi.mock("@/lib/db/team-members", () => ({ listAssignedClientIds: vi.fn() }))
vi.mock("@/lib/audit/record", () => ({ recordAudit: vi.fn() }))
vi.mock("@/lib/db/injuries", () => ({
  create: vi.fn(async (clientUserId: string) => ({ id: "inj-1", client_user_id: clientUserId })),
  listByUser: vi.fn(async () => []),
}))
vi.mock("@/lib/db/training-sessions", () => ({
  upsert: vi.fn(async () => ({ id: "ts-1", session_type: "gym", session_load: 10 })),
  listByUser: vi.fn(async () => []),
}))
vi.mock("@/lib/coach-intel/run-evaluation", () => ({ runEvaluation: vi.fn(async () => undefined) }))
vi.mock("@/lib/coach-intel/check-goals", () => ({ checkGoals: vi.fn(async () => undefined) }))
vi.mock("@/lib/db/performance-tests", () => ({
  create: vi.fn(async () => ({ id: "pt-1", test_type: "cmj", result_value: 40 })),
  listByUser: vi.fn(async () => []),
}))
vi.mock("@/lib/db/athlete-goals", () => ({
  create: vi.fn(async () => ({ id: "g-new" })),
  listByUser: vi.fn(async () => []),
  getById: vi.fn(),
  archive: vi.fn(async (id: string) => ({ id, status: "archived" })),
  markAchieved: vi.fn(),
  update: vi.fn(),
}))
vi.mock("@/lib/db/risk-flags", () => ({
  acknowledge: vi.fn(async (id: string) => ({ id, status: "acknowledged" })),
  dismiss: vi.fn(async (id: string) => ({ id, status: "dismissed" })),
  // Flags are named `flag-of-<client>`; an unknown id has no flag.
  getFlagClientId: vi.fn(async (id: string) => (id.startsWith("flag-of-") ? id.slice("flag-of-".length) : null)),
}))
vi.mock("@/lib/storage", () => ({
  uploadReportPhoto: vi.fn(async () => "https://storage.example/report.png"),
  deleteReportPhoto: vi.fn(async () => undefined),
}))
vi.mock("@/lib/db/client-profiles", () => ({ updateProfile: vi.fn(async () => undefined) }))

import { auth } from "@/lib/auth"
import { listAssignedClientIds } from "@/lib/db/team-members"
import { create as createInjury } from "@/lib/db/injuries"
import { upsert as upsertSession } from "@/lib/db/training-sessions"
import { runEvaluation } from "@/lib/coach-intel/run-evaluation"
import { checkGoals } from "@/lib/coach-intel/check-goals"
import { create as createTest } from "@/lib/db/performance-tests"
import { create as createGoal, getById as getGoal, archive as archiveGoal } from "@/lib/db/athlete-goals"
import { acknowledge as acknowledgeFlag } from "@/lib/db/risk-flags"
import { uploadReportPhoto, deleteReportPhoto } from "@/lib/storage"
import { POST as injuriesPOST } from "@/app/api/injuries/route"
import { POST as sessionsPOST } from "@/app/api/training-sessions/route"
import { POST as testsPOST } from "@/app/api/performance-tests/route"
import { POST as goalsPOST } from "@/app/api/athlete-goals/route"
import { PATCH as goalPATCH, DELETE as goalDELETE } from "@/app/api/athlete-goals/[id]/route"
import { PATCH as flagPATCH } from "@/app/api/risk-flags/[id]/route"
import { POST as photoPOST, DELETE as photoDELETE } from "@/app/api/upload/report-photo/route"

type Session = { user: { id: string; role: string; permissions?: Record<string, unknown> } }

const owner: Session = { user: { id: "owner", role: "admin" } }
/** Holds `clients`, assigned to client-a only. */
const coach: Session = { user: { id: "coach", role: "staff", permissions: { clients: true } } }
/** Staff, but without `clients`: assignments must not matter. */
const marketer: Session = { user: { id: "mkt", role: "staff", permissions: { blog: true } } }
const athlete: Session = { user: { id: "client-a", role: "client" } }

function as(session: Session | null) {
  vi.mocked(auth).mockResolvedValue(session as never)
}

function json(path: string, body: unknown, method = "POST"): Request {
  return new Request(`http://localhost${path}`, {
    method,
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  })
}

const noParams = { params: Promise.resolve({}) }

beforeEach(() => {
  vi.clearAllMocks()
  vi.mocked(listAssignedClientIds).mockImplementation(async (staffId: string) =>
    staffId === "coach" || staffId === "mkt" ? ["client-a"] : [],
  )
})

// ---------------------------------------------------------------------------
// The four create routes share one rule; run every case against each.
// ---------------------------------------------------------------------------

const createRoutes = [
  {
    name: "POST /api/injuries",
    writer: createInjury,
    call: (body: Record<string, unknown>) => injuriesPOST(json("/api/injuries", body), noParams),
    body: {
      body_region: "knee",
      side: "left",
      injury_type: "sprain",
      severity: "minor",
      mechanism: null,
      description: null,
      date_occurred: "2026-11-01",
      date_resolved: null,
      status: "active",
      rehab_milestones: [],
    },
  },
  {
    name: "POST /api/training-sessions",
    writer: upsertSession,
    call: (body: Record<string, unknown>) => sessionsPOST(json("/api/training-sessions", body)),
    body: {
      date: "2026-11-01",
      session_type: "gym",
      rpe: 6,
      duration_min: 60,
      notes: null,
      program_assignment_id: null,
    },
  },
  {
    name: "POST /api/performance-tests",
    writer: createTest,
    call: (body: Record<string, unknown>) => testsPOST(json("/api/performance-tests", body), noParams),
    body: {
      test_type: "cmj",
      custom_name: null,
      result_value: 40,
      result_unit: "cm",
      trial_values: null,
      best_method: "highest",
      test_date: "2026-11-01",
      body_weight_kg: null,
      notes: null,
      video_url: null,
    },
  },
  {
    name: "POST /api/athlete-goals",
    writer: createGoal,
    call: (body: Record<string, unknown>) => goalsPOST(json("/api/athlete-goals", body), noParams),
    body: {
      metric_kind: "weekly_load",
      test_type: null,
      target_value: 1000,
      target_unit: "AU",
      direction: "higher",
      start_value: null,
      deadline: null,
      notes: null,
    },
  },
]

describe.each(createRoutes)("$name", ({ writer, call, body }) => {
  it("staff with clients, assigned client: files it under the CLIENT", async () => {
    as(coach)
    const res = await call({ ...body, client_user_id: "client-a" })
    expect(res.status).toBe(200)
    expect(writer).toHaveBeenCalledTimes(1)
    expect(vi.mocked(writer).mock.calls[0][0]).toBe("client-a")
  })

  it("staff with clients, unassigned client: 403 and nothing written", async () => {
    as(coach)
    const res = await call({ ...body, client_user_id: "client-b" })
    expect(res.status).toBe(403)
    expect(writer).not.toHaveBeenCalled()
  })

  it("staff without clients: 403 even for a client they are assigned", async () => {
    as(marketer)
    const res = await call({ ...body, client_user_id: "client-a" })
    expect(res.status).toBe(403)
    expect(writer).not.toHaveBeenCalled()
  })

  it("a client posting for themselves still works, with or without their own id", async () => {
    as(athlete)
    expect((await call(body)).status).toBe(200)
    expect((await call({ ...body, client_user_id: "client-a" })).status).toBe(200)
    expect(vi.mocked(writer).mock.calls.map((c) => c[0])).toEqual(["client-a", "client-a"])
  })

  it("a client naming another client is refused, not silently refiled under themselves", async () => {
    as(athlete)
    const res = await call({ ...body, client_user_id: "client-b" })
    expect(res.status).toBe(403)
    expect(writer).not.toHaveBeenCalled()
  })

  it("admin is unchanged: any client", async () => {
    as(owner)
    const res = await call({ ...body, client_user_id: "client-b" })
    expect(res.status).toBe(200)
    expect(vi.mocked(writer).mock.calls[0][0]).toBe("client-b")
  })
})

describe("POST /api/training-sessions side effects", () => {
  it("runs the evaluation and goal check on the client, not the staff member", async () => {
    as(coach)
    await sessionsPOST(json("/api/training-sessions", { ...createRoutes[1].body, client_user_id: "client-a" }))
    expect(vi.mocked(runEvaluation).mock.calls[0][0]).toBe("client-a")
    expect(vi.mocked(checkGoals).mock.calls[0][0]).toBe("client-a")
  })
})

// ---------------------------------------------------------------------------
// Goal edit / archive
// ---------------------------------------------------------------------------

describe("PATCH and DELETE /api/athlete-goals/[id]", () => {
  const ctx = { params: Promise.resolve({ id: "g1" }) }
  const patch = () => goalPATCH(json("/api/athlete-goals/g1", { action: "archive" }, "PATCH"), ctx)
  const del = () => goalDELETE(new Request("http://localhost/api/athlete-goals/g1", { method: "DELETE" }), ctx)
  const goalOf = (clientId: string) =>
    vi.mocked(getGoal).mockResolvedValue({ id: "g1", client_user_id: clientId } as never)

  it("staff may archive an assigned client's goal", async () => {
    as(coach)
    goalOf("client-a")
    expect((await patch()).status).toBe(200)
    expect((await del()).status).toBe(200)
    expect(archiveGoal).toHaveBeenCalledTimes(2)
  })

  it("staff may not touch an unassigned client's goal", async () => {
    as(coach)
    goalOf("client-b")
    expect((await patch()).status).toBe(403)
    expect((await del()).status).toBe(403)
    expect(archiveGoal).not.toHaveBeenCalled()
  })

  it("the athlete may edit their own goal, not someone else's", async () => {
    as(athlete)
    goalOf("client-a")
    expect((await patch()).status).toBe(200)
    goalOf("client-b")
    expect((await del()).status).toBe(403)
    expect(archiveGoal).toHaveBeenCalledTimes(1)
  })

  it("admin is unchanged", async () => {
    as(owner)
    goalOf("client-b")
    expect((await patch()).status).toBe(200)
  })
})

// ---------------------------------------------------------------------------
// Risk flags
// ---------------------------------------------------------------------------

describe("PATCH /api/risk-flags/[id]", () => {
  const call = (flagId: string) =>
    flagPATCH(json(`/api/risk-flags/${flagId}`, { action: "acknowledge" }, "PATCH"), {
      params: Promise.resolve({ id: flagId }),
    })

  it("staff may acknowledge a flag on an assigned client", async () => {
    as(coach)
    const res = await call("flag-of-client-a")
    expect(res.status).toBe(200)
    expect(acknowledgeFlag).toHaveBeenCalledWith("flag-of-client-a", "coach")
  })

  it("staff may not acknowledge a flag on an unassigned client", async () => {
    as(coach)
    expect((await call("flag-of-client-b")).status).toBe(403)
    expect(acknowledgeFlag).not.toHaveBeenCalled()
  })

  it("staff without clients and athletes are refused", async () => {
    as(marketer)
    expect((await call("flag-of-client-a")).status).toBe(403)
    as(athlete)
    expect((await call("flag-of-client-a")).status).toBe(403)
    expect(acknowledgeFlag).not.toHaveBeenCalled()
  })

  it("admin is unchanged", async () => {
    as(owner)
    expect((await call("flag-of-client-b")).status).toBe(200)
  })
})

// ---------------------------------------------------------------------------
// Report cover photo (/api/upload is outside the proxy)
// ---------------------------------------------------------------------------

describe("/api/upload/report-photo", () => {
  const png = () => new File([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], "cover.png", { type: "image/png" })
  const upload = (userId: string) => {
    const form = new FormData()
    form.append("userId", userId)
    form.append("file", png())
    return photoPOST(new Request("http://localhost/api/upload/report-photo", { method: "POST", body: form }))
  }
  const remove = (userId: string) => photoDELETE(json("/api/upload/report-photo", { userId }, "DELETE"))

  it("staff may set and remove an assigned client's cover", async () => {
    as(coach)
    expect((await upload("client-a")).status).toBe(200)
    expect(vi.mocked(uploadReportPhoto).mock.calls[0][0]).toBe("client-a")
    expect((await remove("client-a")).status).toBe(200)
    expect(deleteReportPhoto).toHaveBeenCalledWith("client-a")
  })

  it("staff may not touch an unassigned client's cover", async () => {
    as(coach)
    expect((await upload("client-b")).status).toBe(403)
    expect((await remove("client-b")).status).toBe(403)
    expect(uploadReportPhoto).not.toHaveBeenCalled()
    expect(deleteReportPhoto).not.toHaveBeenCalled()
  })

  it("an athlete may not set their own cover (no self-service)", async () => {
    as(athlete)
    expect((await upload("client-a")).status).toBe(403)
    expect(uploadReportPhoto).not.toHaveBeenCalled()
  })

  it("admin is unchanged", async () => {
    as(owner)
    expect((await upload("client-b")).status).toBe(200)
  })
})
