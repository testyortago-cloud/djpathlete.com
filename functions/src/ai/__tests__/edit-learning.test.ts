import { describe, it, expect, vi } from "vitest"
import { readFileSync } from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

const filters: Array<[string, string, unknown]> = []
let rows: unknown[] = []

vi.mock("../../lib/supabase.js", () => ({
  getSupabase: () => {
    const builder = {
      from: () => builder,
      select: () => builder,
      eq: (col: string, val: unknown) => {
        filters.push(["eq", col, val])
        return builder
      },
      gte: (col: string, val: unknown) => {
        filters.push(["gte", col, val])
        return builder
      },
      in: (col: string, val: unknown) => {
        filters.push(["in", col, val])
        return builder
      },
      neq: (col: string, val: unknown) => {
        filters.push(["neq", col, val])
        return builder
      },
      order: () => builder,
      limit: () => builder,
      then: (resolve: (v: unknown) => unknown) => resolve({ data: rows, error: null }),
    }
    return builder
  },
}))

const {
  editScoresFrom,
  getCoachEditRowsFromFn,
  learningFrom,
  tendencyScore,
  coachMarksFor,
  formatLessonsNote,
  countMarkedPicks,
} = await import("../edit-learning.js")
const { EXERCISE_SELECTOR_PROMPT } = await import("../prompts.js")
const { formatLibraryWithPrepOnly } = await import("../working-slots.js")

const removed = (id: string, ai_pick = true) => ({ exercise_id: id, action: "removed" as const, ai_pick })
const added = (id: string) => ({ exercise_id: id, action: "added" as const, ai_pick: false })

describe("editScoresFrom", () => {
  it("lowers an AI pick by 15 each time it is taken out, at most 45", () => {
    expect(editScoresFrom([removed("squat"), removed("squat")]).get("squat")).toBe(-30)
    expect(editScoresFrom([1, 2, 3, 4, 5].map(() => removed("squat"))).get("squat")).toBe(-45)
  })

  it("raises an exercise by 10 each time it is put in, at most 30", () => {
    expect(editScoresFrom([added("goblet")]).get("goblet")).toBe(10)
    expect(editScoresFrom([1, 2, 3, 4].map(() => added("goblet"))).get("goblet")).toBe(30)
  })

  it("ignores taking out an exercise the coach had added themselves", () => {
    expect(editScoresFrom([removed("goblet", false)]).has("goblet")).toBe(false)
  })

  it("ignores a pick that went out with its whole day or week", () => {
    const cleared = { ...removed("squat"), source: "clear_day" as const }
    const deleted = { ...removed("squat"), source: "delete_week" as const }
    expect(editScoresFrom([cleared, deleted]).has("squat")).toBe(false)
    // Control: the same row taken out on its own is a lesson.
    expect(editScoresFrom([{ ...removed("squat"), source: "single" as const }]).get("squat")).toBe(-15)
  })

  it("nets the two when the coach both adds and removes one", () => {
    expect(editScoresFrom([added("lunge"), added("lunge"), removed("lunge")]).get("lunge")).toBe(5)
    expect(
      editScoresFrom([added("row"), removed("row"), removed("row"), added("row"), removed("row")]).get("row"),
    ).toBe(-25)
  })
})

describe("getCoachEditRowsFromFn", () => {
  it("reads only this coach's changes from the last 180 days", async () => {
    rows = [removed("squat")]
    const read = await getCoachEditRowsFromFn("coach-1", new Date("2026-10-31T00:00:00Z"))
    expect(read).toEqual(rows)
    // Set/rep changes and deleted weeks teach nothing, so they must not use up the 1000-row window.
    expect(filters).toEqual([
      ["eq", "coach_id", "coach-1"],
      ["in", "action", ["removed", "added"]],
      ["neq", "source", "delete_week"],
      ["gte", "created_at", "2026-05-04T00:00:00.000Z"],
    ])
  })
})

// ─── Lessons the selector can see (2026-12-01) ───────────────────────────────

const lib = (id: string, category: string[], equipment_required: string[]) => ({
  id,
  name: id,
  category,
  equipment_required,
})
const LIBRARY = [
  lib("hip-stretch", ["flexibility"], []),
  lib("calf-stretch", ["flexibility"], ["slant_board"]),
  lib("leg-press", ["strength"], ["leg_press_machine"]),
  lib("push-up", ["strength"], []),
]
const lessonRow = (exercise_id: string, action: "removed" | "added", program_id: string) => ({
  exercise_id,
  action,
  ai_pick: action === "removed",
  program_id,
  client_id: null,
  slot_role: "accessory",
  source: "single" as const,
})
// 20 hip stretches taken out of 20 programs, 10 leg presses put into 10.
const HISTORY = [
  ...Array.from({ length: 20 }, (_, i) => lessonRow("hip-stretch", "removed", `p${i}`)),
  ...Array.from({ length: 10 }, (_, i) => lessonRow("leg-press", "added", `p${i}`)),
]

describe("learningFrom", () => {
  const learning = learningFrom(HISTORY, LIBRARY)

  it("scores an exercise by its own history plus its kinds", () => {
    // -45 (taken out, capped) -16 (flexibility and no-equipment, both taken out).
    expect(learning.scores.get("hip-stretch")).toBe(-61)
    // +30 (put in, capped) +10 (strength and loaded, both put in).
    expect(learning.scores.get("leg-press")).toBe(40)
  })

  it("moves an exercise the coach never touched by its kinds alone", () => {
    // flexibility (-8) and loaded (+5).
    expect(learning.scores.get("calf-stretch")).toBe(-3)
    // strength (+5) and no-equipment (-8).
    expect(learning.scores.get("push-up")).toBe(-3)
  })

  it("scores nothing when the history holds no lesson", () => {
    expect(learningFrom([], LIBRARY).scores.size).toBe(0)
  })
})

describe("tendencyScore", () => {
  const { lessons } = learningFrom(HISTORY, LIBRARY)
  it("caps the penalty at 16 and the boost at 10", () => {
    const many = {
      ...lessons,
      tendencies: [
        ...["a", "b", "c"].map((kind) => ({ direction: "takes_out" as const, kind, removed: 9, added: 0 })),
        ...["x", "y", "z"].map((kind) => ({ direction: "puts_in" as const, kind, removed: 0, added: 9 })),
      ],
    }
    expect(tendencyScore({ category: ["a", "b", "c"], equipment_required: ["bar"] }, many)).toBe(-16)
    expect(tendencyScore({ category: ["x", "y", "z"], equipment_required: ["bar"] }, many)).toBe(10)
  })
})

describe("coachMarksFor", () => {
  const { lessons } = learningFrom(HISTORY, LIBRARY)

  it("marks what the coach keeps taking out and what they keep putting in", () => {
    expect([...coachMarksFor(lessons, new Set())]).toEqual([
      ["hip-stretch", "avoid"],
      ["leg-press", "prefer"],
    ])
  })

  it("never marks avoid on an exercise the coach chose for this program", () => {
    const marks = coachMarksFor(lessons, new Set(["hip-stretch"]))
    expect(marks.has("hip-stretch")).toBe(false)
    expect(marks.get("leg-press")).toBe("prefer")
  })
})

describe("what the selector reads", () => {
  const { lessons } = learningFrom(HISTORY, LIBRARY)

  it("writes the mark on the library row, beside prep_only", () => {
    const marks = coachMarksFor(lessons, new Set())
    const out = JSON.parse(formatLibraryWithPrepOnly(LIBRARY as never, new Set(["hip-stretch"]), marks))
    expect(out.find((e: { id: string }) => e.id === "hip-stretch")).toMatchObject({ prep_only: true, coach: "avoid" })
    expect(out.find((e: { id: string }) => e.id === "leg-press").coach).toBe("prefer")
    // An untouched row carries neither key.
    expect(out.find((e: { id: string }) => e.id === "push-up")).toEqual(LIBRARY[3])
  })

  it("explains both marks in the selector prompt, as soft", () => {
    expect(EXERCISE_SELECTOR_PROMPT).toContain(
      '"coach": "avoid": the coach has taken this exercise out of several programs',
    )
    expect(EXERCISE_SELECTOR_PROMPT).toContain(
      '"coach": "prefer": the coach has put this exercise into several programs',
    )
    expect(EXERCISE_SELECTOR_PROMPT).toContain("Give it a slot only when no unmarked exercise fits that slot")
  })

  it("states the tendencies in words, and nothing when there are none", () => {
    const note = formatLessonsNote(lessons)
    expect(note).toContain(
      "- Takes out more than they put in: flexibility exercises, exercises that need no equipment.",
    )
    // Equal tilt, so ordered by kind name ("loaded" before "strength").
    expect(note).toContain("- Puts in more than they take out: exercises that use equipment, strength exercises.")
    expect(note).toContain("This program's instructions come first.")
    expect(formatLessonsNote(learningFrom([], LIBRARY).lessons)).toBe("")
  })

  it("counts the marked picks", () => {
    const marks = coachMarksFor(lessons, new Set())
    const picks = ["hip-stretch", "leg-press", "leg-press", "push-up"].map((exercise_id) => ({ exercise_id }))
    expect(countMarkedPicks(picks, marks)).toEqual({ avoid: 1, prefer: 2 })
  })
})

describe("generator wiring", () => {
  const dir = path.dirname(fileURLToPath(import.meta.url))
  it.each(["../orchestrator.ts", "../week-orchestrator.ts"])(
    "%s reads the lessons behind the switch and passes them to the filter",
    (file) => {
      const src = readFileSync(path.join(dir, file), "utf8")
      expect(src).toContain('getSetting<boolean>("ai_learn_from_edits_enabled", true)')
      expect(src).toMatch(/learnFromEdits\s*\?\s*getCoachEditRowsFromFn\(requestedBy\)/)
      expect(src).toMatch(/const editScores = learning\.scores/)
      expect(src).toMatch(/favoriteIds,\s*editScores,/)
      // The selector sees the lessons too: marks on the library rows and the note in its request.
      expect(src).toMatch(/formatLibraryWithPrepOnly\(\w+, prepOnly, coachMarks\)/)
      expect(src).toMatch(/formatLessonsNote\(learning\.lessons\)/)
      // A pool exercise is the coach's own choice for this program in BOTH pool modes, so it is never marked
      // avoid. (preferredIds alone is undefined for a strict pool.)
      expect(src).toMatch(/const programChoiceIds = new Set\(\[.*\.\.\.\(?(poolIds|historyExemptIds)\b/)
    },
  )
})
