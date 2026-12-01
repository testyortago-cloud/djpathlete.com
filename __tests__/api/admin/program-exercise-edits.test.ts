// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest"

const authMock = vi.fn()
const canAccess = vi.fn()
const tenant = vi.fn()
const logExerciseEdit = vi.fn()
const logBulkRemoval = vi.fn()
const getBlockSuggestion = vi.fn()
const pe = vi.hoisted(() => ({
  addExerciseToProgram: vi.fn(),
  removeExerciseFromProgram: vi.fn(),
  updateProgramExercise: vi.fn(),
  getProgramExerciseForEditLog: vi.fn(),
  deleteDayExercises: vi.fn(),
  deleteWeekExercises: vi.fn(),
  // The real list: the route decides what counts as a prescription change from it.
  PRESCRIPTION_FIELDS: [
    "sets",
    "reps",
    "rest_seconds",
    "tempo",
    "rpe_target",
    "intensity_pct",
    "duration_seconds",
    "technique",
  ],
}))
const programs = vi.hoisted(() => ({ getProgramById: vi.fn(), updateProgram: vi.fn() }))
const getLatestAssignmentProgram = vi.fn()

vi.mock("@/lib/auth", () => ({ auth: () => authMock() }))
vi.mock("@/lib/permissions/guard", () => ({ canAccessAdminPath: (...a: unknown[]) => canAccess(...a) }))
vi.mock("@/lib/tenancy/resolve", () => ({ resolveAdminTenantForRequest: (...a: unknown[]) => tenant(...a) }))
vi.mock("@/lib/db/program-exercises", () => pe)
vi.mock("@/lib/db/program-exercise-edits", () => ({
  logExerciseEdit: (...a: unknown[]) => logExerciseEdit(...a),
  logBulkRemoval: (...a: unknown[]) => logBulkRemoval(...a),
  getBlockSuggestion: (...a: unknown[]) => getBlockSuggestion(...a),
}))
vi.mock("@/lib/db/programs", () => programs)
vi.mock("@/lib/db/week-access", () => ({ deleteWeekAccessForWeek: vi.fn(), shiftWeekAccessDown: vi.fn() }))
vi.mock("@/lib/db/assignments", () => ({
  getLatestAssignmentProgram: (...a: unknown[]) => getLatestAssignmentProgram(...a),
  getActiveAssignmentsForProgram: async () => [],
  updateAssignment: vi.fn(),
}))

import { POST as add } from "@/app/api/admin/programs/[id]/exercises/route"
import { DELETE as remove, PATCH as update } from "@/app/api/admin/programs/[id]/exercises/[exerciseId]/route"
import { POST as clearDay } from "@/app/api/admin/programs/[id]/clear-day/route"
import { POST as deleteWeek } from "@/app/api/admin/programs/[id]/delete-week/route"
import { GET as previousProgram } from "@/app/api/admin/clients/[id]/previous-program/route"

const EX = "11111111-2222-4333-8444-555555555555"
const programCtx = { params: Promise.resolve({ id: "prog-1" }) }
const rowCtx = { params: Promise.resolve({ id: "prog-1", exerciseId: "pe-1" }) }

beforeEach(() => {
  vi.clearAllMocks()
  authMock.mockResolvedValue({ user: { id: "coach-1", role: "admin" } })
  canAccess.mockResolvedValue(true)
  tenant.mockResolvedValue({ businessId: "biz-1" })
  logExerciseEdit.mockResolvedValue(true)
  logBulkRemoval.mockResolvedValue(0)
  getBlockSuggestion.mockResolvedValue(null)
})

describe("POST /api/admin/programs/[id]/exercises", () => {
  it("logs the exercise as put in, for this coach and business", async () => {
    pe.addExerciseToProgram.mockResolvedValue({ id: "pe-9", exercise_id: EX, week_number: 2, day_of_week: 3 })
    const res = await add(
      new Request("http://x/api", {
        method: "POST",
        body: JSON.stringify({ exercise_id: EX, day_of_week: 3, week_number: 2, order_index: 0 }),
      }),
      programCtx,
    )
    expect(res.status).toBe(201)
    expect(logExerciseEdit).toHaveBeenCalledWith({
      programId: "prog-1",
      exerciseId: EX,
      action: "added",
      aiPick: false,
      weekNumber: 2,
      dayOfWeek: 3,
      businessId: "biz-1",
      coachId: "coach-1",
    })
  })
})

describe("DELETE /api/admin/programs/[id]/exercises/[exerciseId]", () => {
  it("logs an AI pick as taken out when the row had a slot role", async () => {
    pe.removeExerciseFromProgram.mockResolvedValue({
      program_id: "prog-1",
      exercise_id: EX,
      slot_role: "primary_compound",
      week_number: 1,
      day_of_week: 1,
    })
    const res = await remove(new Request("http://x/api", { method: "DELETE" }), rowCtx)
    expect(res.status).toBe(200)
    expect(logExerciseEdit).toHaveBeenCalledWith(
      expect.objectContaining({ action: "removed", aiPick: true, slotRole: "primary_compound" }),
    )
    expect(await res.json()).toEqual({ success: true })
  })

  it("answers with a block offer when this coach has taken the AI pick out of three programs", async () => {
    pe.removeExerciseFromProgram.mockResolvedValue({
      program_id: "prog-1",
      exercise_id: EX,
      slot_role: "accessory",
      week_number: 1,
      day_of_week: 1,
    })
    const offer = { exercise_id: EX, name: "Banded shoulder rotation", programs: 3 }
    getBlockSuggestion.mockResolvedValue(offer)
    const res = await remove(new Request("http://x/api", { method: "DELETE" }), rowCtx)
    expect(await res.json()).toEqual({ success: true, suggest_block: offer })
    expect(getBlockSuggestion).toHaveBeenCalledWith("coach-1", EX)
  })

  it("never offers a block for an exercise the coach had added themselves", async () => {
    pe.removeExerciseFromProgram.mockResolvedValue({
      program_id: "prog-1",
      exercise_id: EX,
      slot_role: null,
      week_number: 1,
      day_of_week: 1,
    })
    getBlockSuggestion.mockResolvedValue({ exercise_id: EX, name: "x", programs: 9 })
    const res = await remove(new Request("http://x/api", { method: "DELETE" }), rowCtx)
    expect(await res.json()).toEqual({ success: true })
    expect(getBlockSuggestion).not.toHaveBeenCalled()
  })

  it("still answers success when the block offer cannot be worked out", async () => {
    pe.removeExerciseFromProgram.mockResolvedValue({
      program_id: "prog-1",
      exercise_id: EX,
      slot_role: "accessory",
      week_number: 1,
      day_of_week: 1,
    })
    getBlockSuggestion.mockRejectedValue(new Error("db down"))
    const res = await remove(new Request("http://x/api", { method: "DELETE" }), rowCtx)
    expect(res.status).toBe(200)
    expect(await res.json()).toEqual({ success: true })
  })

  it("marks a hand-added row as not an AI pick", async () => {
    pe.removeExerciseFromProgram.mockResolvedValue({
      program_id: "prog-1",
      exercise_id: EX,
      slot_role: null,
      week_number: 1,
      day_of_week: 1,
    })
    await remove(new Request("http://x/api", { method: "DELETE" }), rowCtx)
    expect(logExerciseEdit).toHaveBeenCalledWith(expect.objectContaining({ action: "removed", aiPick: false }))
  })

  it("still answers success when the log cannot be written: the edit itself was saved", async () => {
    pe.removeExerciseFromProgram.mockResolvedValue({
      program_id: "prog-1",
      exercise_id: EX,
      slot_role: "accessory",
      week_number: 1,
      day_of_week: 1,
    })
    logExerciseEdit.mockRejectedValue(new Error("db down"))
    const res = await remove(new Request("http://x/api", { method: "DELETE" }), rowCtx)
    expect(res.status).toBe(200)
  })

  it("logs nothing when the row was already gone", async () => {
    pe.removeExerciseFromProgram.mockResolvedValue(null)
    const res = await remove(new Request("http://x/api", { method: "DELETE" }), rowCtx)
    expect(res.status).toBe(200)
    expect(logExerciseEdit).not.toHaveBeenCalled()
  })
})

// The proxy only evaluates STAFF sessions under /api/admin: an anonymous or client request reaches the handler.
// Until 2026-12-01 these three handlers had no check of their own, so anyone holding a row id could add, change
// or delete a program's exercises through the service-role client.
describe("the program exercise routes refuse a caller without admin access", () => {
  const callers: Array<[string, () => void]> = [
    ["nobody signed in", () => authMock.mockResolvedValue(null)],
    ["a signed-in user without access (a client)", () => canAccess.mockResolvedValue(false)],
  ]

  it.each(callers)("POST adds nothing for %s", async (_who, arrange) => {
    arrange()
    const res = await add(
      new Request("http://x/api", {
        method: "POST",
        body: JSON.stringify({ exercise_id: EX, day_of_week: 3, week_number: 2, order_index: 0 }),
      }),
      programCtx,
    )
    expect(res.status).toBe(403)
    expect(pe.addExerciseToProgram).not.toHaveBeenCalled()
    expect(logExerciseEdit).not.toHaveBeenCalled()
  })

  it.each(callers)("PATCH changes nothing for %s", async (_who, arrange) => {
    arrange()
    const res = await update(
      new Request("http://x/api", { method: "PATCH", body: JSON.stringify({ sets: 9 }) }),
      rowCtx,
    )
    expect(res.status).toBe(403)
    expect(pe.updateProgramExercise).not.toHaveBeenCalled()
    expect(pe.getProgramExerciseForEditLog).not.toHaveBeenCalled()
  })

  it.each(callers)("DELETE removes nothing for %s", async (_who, arrange) => {
    arrange()
    const res = await remove(new Request("http://x/api", { method: "DELETE" }), rowCtx)
    expect(res.status).toBe(403)
    expect(pe.removeExerciseFromProgram).not.toHaveBeenCalled()
    expect(getBlockSuggestion).not.toHaveBeenCalled()
  })

  it("control: the same DELETE goes through for a caller with access", async () => {
    pe.removeExerciseFromProgram.mockResolvedValue(null)
    const res = await remove(new Request("http://x/api", { method: "DELETE" }), rowCtx)
    expect(res.status).toBe(200)
    expect(pe.removeExerciseFromProgram).toHaveBeenCalledWith("pe-1")
  })
})

describe("PATCH /api/admin/programs/[id]/exercises/[exerciseId]", () => {
  const aiPick = {
    program_id: "prog-1",
    exercise_id: EX,
    slot_role: "accessory",
    week_number: 2,
    day_of_week: 4,
    sets: 3,
    reps: "10",
    rest_seconds: 60,
    tempo: null,
    rpe_target: null,
    intensity_pct: null,
    duration_seconds: null,
    technique: "straight_set",
  }
  const patch = (body: unknown) =>
    update(new Request("http://x/api", { method: "PATCH", body: JSON.stringify(body) }), rowCtx)

  beforeEach(() => {
    pe.getProgramExerciseForEditLog.mockResolvedValue(aiPick)
    pe.updateProgramExercise.mockResolvedValue({ id: "pe-1" })
  })

  it("logs the prescription fields the coach changed on an AI pick, with before and after", async () => {
    const res = await patch({ sets: 4, reps: "6", rest_seconds: 60 })
    expect(res.status).toBe(200)
    expect(logExerciseEdit).toHaveBeenCalledWith({
      programId: "prog-1",
      exerciseId: EX,
      action: "changed",
      aiPick: true,
      weekNumber: 2,
      dayOfWeek: 4,
      slotRole: "accessory",
      // rest_seconds was sent but did not change, so it is not in the record.
      changes: { sets: { from: 3, to: 4 }, reps: { from: "10", to: "6" } },
      businessId: "biz-1",
      coachId: "coach-1",
    })
  })

  it("logs nothing when the values sent are the ones already stored", async () => {
    await patch({ sets: 3, reps: "10" })
    expect(logExerciseEdit).not.toHaveBeenCalled()
  })

  it("logs nothing for a change to an exercise the coach added themselves", async () => {
    pe.getProgramExerciseForEditLog.mockResolvedValue({ ...aiPick, slot_role: null })
    await patch({ sets: 5 })
    expect(logExerciseEdit).not.toHaveBeenCalled()
    expect(pe.updateProgramExercise).toHaveBeenCalled()
  })

  it("does not read or log on a drag-move, which sends no prescription field", async () => {
    const res = await patch({ day_of_week: 2, order_index: 0 })
    expect(res.status).toBe(200)
    expect(pe.getProgramExerciseForEditLog).not.toHaveBeenCalled()
    expect(logExerciseEdit).not.toHaveBeenCalled()
  })

  it("still saves the change when the row cannot be read for the log", async () => {
    pe.getProgramExerciseForEditLog.mockRejectedValue(new Error("db down"))
    const res = await patch({ sets: 5 })
    expect(res.status).toBe(200)
    expect(pe.updateProgramExercise).toHaveBeenCalledWith("pe-1", { sets: 5 })
    expect(logExerciseEdit).not.toHaveBeenCalled()
  })
})

describe("POST /api/admin/programs/[id]/clear-day", () => {
  const removed = [
    { exercise_id: EX, slot_role: "primary_compound", week_number: 2, day_of_week: 3 },
    { exercise_id: "own", slot_role: null, week_number: 2, day_of_week: 3 },
  ]

  it("logs what the cleared day held, as a cleared day", async () => {
    pe.deleteDayExercises.mockResolvedValue(removed)
    const res = await clearDay(
      new Request("http://x/api", { method: "POST", body: JSON.stringify({ weekNumber: 2, dayOfWeek: 3 }) }),
      programCtx,
    )
    expect(res.status).toBe(200)
    expect(logBulkRemoval).toHaveBeenCalledWith({
      programId: "prog-1",
      source: "clear_day",
      rows: removed,
      businessId: "biz-1",
      coachId: "coach-1",
    })
  })

  it("still answers success when the log cannot be written: the day was cleared", async () => {
    pe.deleteDayExercises.mockResolvedValue(removed)
    logBulkRemoval.mockRejectedValue(new Error("db down"))
    const res = await clearDay(
      new Request("http://x/api", { method: "POST", body: JSON.stringify({ weekNumber: 2, dayOfWeek: 3 }) }),
      programCtx,
    )
    expect(res.status).toBe(200)
  })
})

describe("POST /api/admin/programs/[id]/delete-week", () => {
  it("logs what the deleted week held, as a deleted week", async () => {
    const removed = [{ exercise_id: EX, slot_role: "accessory", week_number: 3, day_of_week: 1 }]
    programs.getProgramById.mockResolvedValue({ duration_weeks: 4, hidden_weeks: null })
    pe.deleteWeekExercises.mockResolvedValue(removed)
    const res = await deleteWeek(
      new Request("http://x/api", { method: "POST", body: JSON.stringify({ weekNumber: 3 }) }),
      programCtx,
    )
    expect(res.status).toBe(200)
    expect(logBulkRemoval).toHaveBeenCalledWith({
      programId: "prog-1",
      source: "delete_week",
      rows: removed,
      businessId: "biz-1",
      coachId: "coach-1",
    })
  })
})

describe("GET /api/admin/clients/[id]/previous-program", () => {
  const ctx = { params: Promise.resolve({ id: "client-1" }) }

  it("names the program the generator will follow on from", async () => {
    getLatestAssignmentProgram.mockResolvedValue({
      name: "Shoulder Rebuild",
      start_date: "2026-08-01",
      status: "completed",
    })
    const res = await previousProgram(new Request("http://x/api"), ctx)
    expect(await res.json()).toEqual({
      program: { name: "Shoulder Rebuild", start_date: "2026-08-01", status: "completed" },
    })
    expect(getLatestAssignmentProgram).toHaveBeenCalledWith("client-1")
  })

  it("refuses a caller without admin access", async () => {
    canAccess.mockResolvedValue(false)
    const res = await previousProgram(new Request("http://x/api"), ctx)
    expect(res.status).toBe(403)
    expect(getLatestAssignmentProgram).not.toHaveBeenCalled()
  })
})
