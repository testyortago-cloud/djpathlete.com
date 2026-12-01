// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest"

let program: Record<string, unknown> | null = null
let existingBlock: Record<string, unknown> | null = null
let count = 1
/** What a list read of each table answers. */
let tableRows: Record<string, unknown[]> = {}
const inserts: unknown[] = []
const filters: Array<[string, string, string, unknown?]> = []

vi.mock("@/lib/supabase", () => ({
  createServiceRoleClient: () => ({
    from(table: string) {
      const note = (op: string) => (col: string, val?: unknown) => {
        filters.push([table, op, col, val])
        return builder
      }
      const builder = {
        select: () => builder,
        eq: note("eq"),
        gte: note("gte"),
        is: note("is"),
        not: note("not"),
        in: note("in"),
        neq: note("neq"),
        order: () => builder,
        limit: () => builder,
        maybeSingle: async () => ({ data: table === "exercise_blocks" ? existingBlock : program, error: null }),
        insert: async (row: unknown) => {
          inserts.push({ table, row })
          return { error: null }
        },
        then: (resolve: (v: unknown) => unknown) => resolve({ data: tableRows[table] ?? null, count, error: null }),
      }
      return builder
    },
  }),
}))

import {
  getBlockSuggestion,
  getExerciseEditSummary,
  getLessonUse,
  logBulkRemoval,
  logExerciseEdit,
  summarizeEdits,
} from "@/lib/db/program-exercise-edits"

const input = {
  businessId: "biz-1",
  coachId: "coach-1",
  programId: "prog-1",
  exerciseId: "ex-1",
  action: "added" as const,
  aiPick: false,
  weekNumber: 2,
  dayOfWeek: 3,
}

beforeEach(() => {
  program = { is_ai_generated: true, ai_generation_params: { request: { client_id: "client-1" } } }
  existingBlock = null
  count = 1
  tableRows = {}
  inserts.length = 0
  filters.length = 0
})

describe("logExerciseEdit", () => {
  it("writes a row for an AI program, with the client it was made for", async () => {
    expect(await logExerciseEdit(input)).toBe(true)
    expect(inserts).toEqual([
      {
        table: "program_exercise_edits",
        row: {
          business_id: "biz-1",
          coach_id: "coach-1",
          program_id: "prog-1",
          client_id: "client-1",
          exercise_id: "ex-1",
          action: "added",
          ai_pick: false,
          week_number: 2,
          day_of_week: 3,
          slot_role: null,
          changes: null,
        },
      },
    ])
  })

  it("keeps the slot the AI had filled, and what the coach changed", async () => {
    const changes = { reps: { from: "10", to: "6" } }
    await logExerciseEdit({ ...input, action: "changed", aiPick: true, slotRole: "accessory", changes })
    expect((inserts[0] as { row: Record<string, unknown> }).row).toMatchObject({
      action: "changed",
      ai_pick: true,
      slot_role: "accessory",
      changes,
    })
  })

  it("skips a hand-built program", async () => {
    program = { is_ai_generated: false, ai_generation_params: null }
    expect(await logExerciseEdit(input)).toBe(false)
    expect(inserts).toEqual([])
  })

  it("skips an added exercise that is already elsewhere in the program (a duplicate or copy)", async () => {
    count = 2
    expect(await logExerciseEdit(input)).toBe(false)
    expect(inserts).toEqual([])
  })

  it("still logs a removal of an exercise that appears elsewhere in the program", async () => {
    count = 3
    expect(await logExerciseEdit({ ...input, action: "removed", aiPick: true })).toBe(true)
    expect(inserts).toHaveLength(1)
  })
})

describe("logBulkRemoval", () => {
  const rows = [
    { exercise_id: "ex-ai-1", slot_role: "primary_compound", week_number: 2, day_of_week: 3 },
    { exercise_id: "ex-own", slot_role: null, week_number: 2, day_of_week: 3 },
    { exercise_id: "ex-ai-2", slot_role: "warm_up", week_number: 2, day_of_week: 3 },
  ]
  const bulk = { businessId: "biz-1", coachId: "coach-1", programId: "prog-1", source: "clear_day" as const, rows }

  it("writes one row per AI pick, marked with how it left, and skips the coach's own additions", async () => {
    expect(await logBulkRemoval(bulk)).toBe(2)
    expect(inserts).toHaveLength(1)
    const written = (inserts[0] as { table: string; row: Array<Record<string, unknown>> }).row
    expect(written.map((r) => [r.exercise_id, r.slot_role, r.source, r.action, r.ai_pick])).toEqual([
      ["ex-ai-1", "primary_compound", "clear_day", "removed", true],
      ["ex-ai-2", "warm_up", "clear_day", "removed", true],
    ])
    expect(written[0]).toMatchObject({
      business_id: "biz-1",
      coach_id: "coach-1",
      program_id: "prog-1",
      client_id: "client-1",
    })
  })

  it("writes nothing for a hand-built program", async () => {
    program = { is_ai_generated: false, ai_generation_params: null }
    expect(await logBulkRemoval(bulk)).toBe(0)
    expect(inserts).toEqual([])
  })

  it("writes nothing when the day held only the coach's own exercises", async () => {
    expect(await logBulkRemoval({ ...bulk, rows: [rows[1]] })).toBe(0)
    expect(inserts).toEqual([])
  })
})

describe("summarizeEdits", () => {
  const row = (exercise_id: string, action: "removed" | "added" | "changed", ai_pick: boolean, created_at: string) => ({
    exercise_id,
    action,
    ai_pick,
    created_at,
    program_id: "prog-a",
    client_id: null,
    week_number: 1,
    day_of_week: 1,
    exercises: { name: exercise_id.toUpperCase(), category: ["strength"], equipment_required: [] as string[] },
    programs: { name: "Block A" },
  })

  it("counts only AI picks as taken out, and ranks the most frequent first", () => {
    const s = summarizeEdits([
      row("squat", "removed", true, "2026-10-03"),
      row("squat", "removed", true, "2026-10-02"),
      row("lunge", "removed", true, "2026-10-01"),
      row("goblet", "removed", false, "2026-10-04"),
      row("goblet", "added", false, "2026-10-05"),
    ])
    expect(s.removed).toBe(3)
    expect(s.added).toBe(1)
    expect(s.topRemoved.map((c) => [c.name, c.count])).toEqual([
      ["SQUAT", 2],
      ["LUNGE", 1],
    ])
    expect(s.topAdded.map((c) => c.name)).toEqual(["GOBLET"])
    expect(s.recent.map((r) => `${r.action} ${r.exercise}`)).toEqual([
      "added GOBLET",
      "removed SQUAT",
      "removed SQUAT",
      "removed LUNGE",
    ])
  })

  it("reports the lessons the generator draws from the same rows", () => {
    const s = summarizeEdits([
      { ...row("squat", "removed", true, "2026-10-01"), program_id: "p1" },
      { ...row("squat", "removed", true, "2026-10-02"), program_id: "p2" },
      { ...row("squat", "removed", true, "2026-10-03"), program_id: "p3" },
      { ...row("nordic", "added", false, "2026-10-04"), program_id: "p1" },
      { ...row("nordic", "added", false, "2026-10-05"), program_id: "p2" },
    ])
    expect(s.lessons.avoid).toEqual([{ exercise_id: "squat", name: "SQUAT", programs: 3 }])
    expect(s.lessons.blockSuggestions).toHaveLength(1)
    expect(s.lessons.prefer).toEqual([{ exercise_id: "nordic", name: "NORDIC", programs: 2 }])
  })

  it("draws no lesson from an exercise that is switched off: the generator cannot pick it", () => {
    const off = (program_id: string) => {
      const r = row("squat", "removed", true, "2026-10-01")
      return { ...r, program_id, exercises: { ...r.exercises, is_active: false } }
    }
    expect(summarizeEdits([off("p1"), off("p2")]).lessons.avoid).toEqual([])
  })

  it("shows a cleared day as one line, and keeps it out of the per-exercise counts", () => {
    const cleared = (exercise_id: string) => ({
      ...row(exercise_id, "removed", true, "2026-10-06T10:00:00Z"),
      source: "clear_day" as const,
      day_of_week: 2,
    })
    const s = summarizeEdits([
      cleared("squat"),
      cleared("lunge"),
      cleared("row"),
      row("press", "removed", true, "2026-10-05"),
    ])
    expect(s.removed).toBe(1)
    expect(s.topRemoved.map((c) => c.name)).toEqual(["PRESS"])
    expect(s.recent[0]).toMatchObject({ source: "clear_day", exercise: null, count: 3, week_number: 1, day_of_week: 2 })
    expect(s.recent).toHaveLength(2)
  })

  it("shows a deleted week as one line for the whole week", () => {
    const deleted = (exercise_id: string, day_of_week: number) => ({
      ...row(exercise_id, "removed", true, "2026-10-06T10:00:00Z"),
      source: "delete_week" as const,
      week_number: 4,
      day_of_week,
    })
    const s = summarizeEdits([deleted("squat", 1), deleted("lunge", 3)])
    expect(s.recent).toEqual([
      expect.objectContaining({ source: "delete_week", count: 2, week_number: 4, day_of_week: null }),
    ])
  })

  it("describes a set and rep change in words", () => {
    const s = summarizeEdits([
      {
        ...row("squat", "changed", true, "2026-10-07"),
        changes: { reps: { from: "10", to: "6" }, sets: { from: 3, to: 4 }, tempo: { from: null, to: "3-1-1" } },
      },
    ])
    expect(s.recent[0]).toMatchObject({
      action: "changed",
      exercise: "SQUAT",
      detail: "reps 10 → 6, sets 3 → 4, tempo none → 3-1-1",
    })
    // A change is not a removal.
    expect(s.removed).toBe(0)
  })
})

describe("getExerciseEditSummary", () => {
  it("reads the lesson rows with the generator's filter, and the latest changes without it", async () => {
    tableRows.program_exercise_edits = []
    await getExerciseEditSummary("coach-1", new Date("2026-12-01T00:00:00Z"))
    expect(filters).toEqual([
      // The lessons: only rows a lesson can use, as functions/src/ai/edit-learning.ts reads them.
      ["program_exercise_edits", "eq", "coach_id", "coach-1"],
      ["program_exercise_edits", "in", "action", ["removed", "added"]],
      ["program_exercise_edits", "neq", "source", "delete_week"],
      ["program_exercise_edits", "gte", "created_at", "2026-06-04T00:00:00.000Z"],
      // The latest changes: every kind.
      ["program_exercise_edits", "eq", "coach_id", "coach-1"],
      ["program_exercise_edits", "gte", "created_at", "2026-06-04T00:00:00.000Z"],
    ])
  })

  it("lists set/rep changes and deleted weeks from the latest rows without letting them into the lessons", () => {
    const base = {
      ai_pick: true,
      program_id: "p1",
      client_id: null,
      week_number: 1,
      day_of_week: 1,
      exercises: { name: "SQUAT", category: ["strength"], equipment_required: [] as string[] },
      programs: { name: "Block A" },
    }
    const lessonRows = [{ ...base, exercise_id: "squat", action: "removed" as const, created_at: "2026-10-01" }]
    const recentRows = [
      {
        ...base,
        exercise_id: "squat",
        action: "changed" as const,
        created_at: "2026-10-03",
        changes: { reps: { from: "10", to: "6" } },
      },
      {
        ...base,
        exercise_id: "squat",
        action: "removed" as const,
        created_at: "2026-10-02",
        source: "delete_week" as const,
      },
      ...lessonRows,
    ]
    const s = summarizeEdits(lessonRows, recentRows)
    expect(s.removed).toBe(1)
    expect(s.recent.map((r) => [r.action, r.source, r.detail])).toEqual([
      ["changed", "single", "reps 10 → 6"],
      ["removed", "delete_week", null],
      ["removed", "single", null],
    ])
  })
})

describe("getBlockSuggestion", () => {
  const removal = (program_id: string, over: Record<string, unknown> = {}) => ({
    exercise_id: "ex-1",
    action: "removed",
    ai_pick: true,
    program_id,
    client_id: null,
    slot_role: "accessory",
    source: "single",
    exercises: { name: "Banded shoulder rotation" },
    ...over,
  })

  it("offers a block once the coach has taken an AI pick out of three programs", async () => {
    tableRows.program_exercise_edits = [removal("p1"), removal("p2"), removal("p3")]
    expect(await getBlockSuggestion("coach-1", "ex-1", new Date("2026-12-01T00:00:00Z"))).toEqual({
      exercise_id: "ex-1",
      name: "Banded shoulder rotation",
      programs: 3,
    })
    // Read by coach and exercise, inside the learning window.
    expect(filters.filter(([table]) => table === "program_exercise_edits")).toEqual([
      ["program_exercise_edits", "eq", "coach_id", "coach-1"],
      ["program_exercise_edits", "eq", "exercise_id", "ex-1"],
      ["program_exercise_edits", "gte", "created_at", "2026-06-04T00:00:00.000Z"],
    ])
  })

  it("makes no offer at two programs", async () => {
    tableRows.program_exercise_edits = [removal("p1"), removal("p2")]
    expect(await getBlockSuggestion("coach-1", "ex-1")).toBeNull()
  })

  it("makes no offer for an exercise that is already blocked for every client", async () => {
    tableRows.program_exercise_edits = [removal("p1"), removal("p2"), removal("p3")]
    existingBlock = { id: "block-1" }
    expect(await getBlockSuggestion("coach-1", "ex-1")).toBeNull()
    // The check is for this coach's studio-wide block, not a per-client one.
    expect(filters.filter(([table]) => table === "exercise_blocks")).toEqual([
      ["exercise_blocks", "eq", "coach_id", "coach-1"],
      ["exercise_blocks", "eq", "exercise_id", "ex-1"],
      ["exercise_blocks", "is", "client_id", null],
    ])
  })

  it("makes no offer when the coach also puts the exercise in", async () => {
    tableRows.program_exercise_edits = [
      removal("p1"),
      removal("p2"),
      removal("p3"),
      removal("p4", { action: "added", ai_pick: false }),
    ]
    expect(await getBlockSuggestion("coach-1", "ex-1")).toBeNull()
  })
})

describe("getLessonUse", () => {
  it("lists the runs that recorded lessons, newest first, and skips the ones that did not", async () => {
    tableRows.ai_generation_log = [
      {
        created_at: "2026-12-02T10:00:00Z",
        output_summary: {
          program_name: "Block B",
          lessons: {
            avoid_marked: 12,
            prefer_marked: 4,
            avoid_used: 1,
            prefer_used: 3,
            tendencies: ["takes_out:flexibility"],
            equipment_source: "coach_default",
          },
        },
      },
      { created_at: "2026-11-20T10:00:00Z", output_summary: { program_name: "Before lessons" } },
      { created_at: "2026-11-19T10:00:00Z", output_summary: null },
    ]
    expect(await getLessonUse("coach-1")).toEqual([
      {
        created_at: "2026-12-02T10:00:00Z",
        program: "Block B",
        avoid_marked: 12,
        prefer_marked: 4,
        avoid_used: 1,
        prefer_used: 3,
        tendencies: ["takes_out:flexibility"],
        equipment_source: "coach_default",
      },
    ])
    expect(filters).toEqual([
      ["ai_generation_log", "eq", "requested_by", "coach-1"],
      ["ai_generation_log", "eq", "status", "completed"],
      ["ai_generation_log", "not", "program_id", "is"],
    ])
  })
})
