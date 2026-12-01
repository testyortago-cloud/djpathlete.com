import { describe, it, expect } from "vitest"
import {
  asksForPrepWork,
  buildMissFeedback,
  difficultyCeilingFor,
  findWorkingSlotMisses,
  floorTierFor,
  formatLibraryWithPrepOnly,
  isFiller,
  prepOnlyIds,
  shouldRetryForMisses,
} from "../working-slots.js"
import { validateAssignmentAgainstCeiling } from "../schemas.js"
import type { CompressedExercise, ExerciseSlot, ProgramWeek } from "../types.js"

function ex(id: string, over: Partial<CompressedExercise> = {}): CompressedExercise {
  return {
    id,
    name: id,
    category: ["strength"],
    difficulty: "intermediate",
    difficulty_score: 5,
    muscle_group: null,
    movement_pattern: "squat",
    primary_muscles: [],
    secondary_muscles: [],
    force_type: null,
    laterality: null,
    equipment_required: [],
    is_bodyweight: false,
    training_intent: ["build"],
    sport_tags: [],
    plane_of_motion: [],
    joints_loaded: [],
    ...over,
  }
}

function slot(slot_id: string, role: ExerciseSlot["role"], movement_pattern: ExerciseSlot["movement_pattern"]): ExerciseSlot {
  return {
    slot_id,
    role,
    movement_pattern,
    target_muscles: [],
    sets: 3,
    reps: "8",
    rest_seconds: 60,
    rpe_target: 7,
    tempo: null,
    group_tag: null,
    technique: "straight_set",
  }
}

function week(slots: ExerciseSlot[]): ProgramWeek {
  return { week_number: 1, phase: "p", intensity_modifier: "moderate", days: [{ day_of_week: 2, label: "d", focus: "f", slots }] }
}

describe("difficultyCeilingFor", () => {
  // The library's real scale (prod, 2026-12-01): beginner <= 4, intermediate 5-6, advanced 7+.
  const library = [
    { id: "b", difficulty: "beginner", difficulty_score: 3 },
    { id: "i", difficulty: "intermediate", difficulty_score: 6 },
    { id: "a", difficulty: "advanced", difficulty_score: 8 },
  ]
  const check = (level: string, exerciseId: string, weekNumber: number) =>
    validateAssignmentAgainstCeiling(
      { assignments: [{ slot_id: "s", exercise_id: exerciseId, exercise_name: exerciseId, notes: null }], substitution_notes: [] },
      difficultyCeilingFor(level, [1, 2, 3]),
      new Map([["s", weekNumber]]),
      library,
    ).ok

  it("lets an athlete use exercises of their own tier from week 1", () => {
    expect(check("intermediate", "i", 1)).toBe(true)
    expect(check("advanced", "a", 1)).toBe(true)
    expect(check("elite", "a", 3)).toBe(true)
  })

  it("still stops a tier above the athlete's", () => {
    expect(check("beginner", "i", 3)).toBe(false)
    expect(check("intermediate", "a", 3)).toBe(false)
    expect(check("beginner", "b", 1)).toBe(true)
  })

  it("covers every week asked for", () => {
    expect(difficultyCeilingFor("elite", [4, 5]).map((c) => c.week_number)).toEqual([4, 5])
  })
})

describe("floorTierFor", () => {
  it("sets a floor only for a recorded intermediate-or-higher level", () => {
    expect(floorTierFor("intermediate", "comfortable")).toBe("intermediate")
    expect(floorTierFor("advanced", null)).toBe("intermediate")
    expect(floorTierFor("elite", "expert")).toBe("intermediate")
  })

  it("sets none for a beginner, an unknown level, or an athlete still learning to move", () => {
    expect(floorTierFor("beginner", "proficient")).toBeNull()
    expect(floorTierFor(null, null)).toBeNull()
    expect(floorTierFor(undefined, "expert")).toBeNull()
    expect(floorTierFor("elite", "learning")).toBeNull()
  })
})

describe("isFiller", () => {
  it("is true only when every category is mobility or flexibility", () => {
    expect(isFiller(ex("a", { category: ["mobility"] }))).toBe(true)
    expect(isFiller(ex("b", { category: ["flexibility", "mobility"] }))).toBe(true)
    expect(isFiller(ex("c", { category: ["strength", "mobility"] }))).toBe(false)
    expect(isFiller(ex("d", { category: [] }))).toBe(false)
  })
})

describe("asksForPrepWork", () => {
  it("is true when the coach's words ask for mobility, stretching, warm-up or activation work", () => {
    expect(asksForPrepWork("2 mobility based exercises")).toBe(true)
    expect(asksForPrepWork("finish with stretching")).toBe(true)
    expect(asksForPrepWork("Start with a warm-up")).toBe(true)
    expect(asksForPrepWork("glute activation first")).toBe(true)
  })

  it("is false for rest and recovery wording, and for no instructions", () => {
    expect(asksForPrepWork("45-60 sec rest, full neural recovery between sets")).toBe(false)
    expect(asksForPrepWork("3 power exercises, 2 core")).toBe(false)
    expect(asksForPrepWork(null)).toBe(false)
  })
})

describe("prepOnlyIds", () => {
  const rules = { floor: "intermediate" as const, capFiller: true }
  const squatWeek = week([slot("s1", "primary_compound", "squat"), slot("s2", "warm_up", "squat")])

  it("flags below-floor exercises and pure mobility drills, and leaves at-level work alone", () => {
    const library = [
      ex("easy", { difficulty: "beginner" }),
      ex("level-1"),
      ex("level-2"),
      ex("hard", { difficulty: "advanced" }),
      ex("stretch", { difficulty: "beginner", category: ["flexibility"] }),
    ]
    expect([...prepOnlyIds(library, squatWeek, rules)].sort()).toEqual(["easy", "stretch"])
  })

  it("releases easy exercises for a pattern with too few at-level ones left, but never a mobility drill", () => {
    const library = [
      ex("easy", { difficulty: "beginner" }),
      ex("level-1"),
      ex("used", {}),
      ex("stretch", { difficulty: "beginner", category: ["mobility"] }),
    ]
    // One squat working slot needs two unused at-level squats; "used" is on the avoid list.
    const flagged = prepOnlyIds(library, squatWeek, rules, { avoidIds: new Set(["used"]) })
    expect([...flagged]).toEqual(["stretch"])
  })

  it("keeps another pattern's easy exercises flagged when only one pattern is short", () => {
    const library = [
      ex("easy-squat", { difficulty: "beginner" }),
      ex("easy-hinge", { difficulty: "beginner", movement_pattern: "hinge" }),
      ex("hinge-1", { movement_pattern: "hinge" }),
      ex("hinge-2", { movement_pattern: "hinge" }),
    ]
    const w = week([slot("s1", "accessory", "squat"), slot("s2", "accessory", "hinge")])
    expect([...prepOnlyIds(library, w, rules)]).toEqual(["easy-hinge"])
  })

  it("never flags an exercise the coach named or pooled", () => {
    const library = [ex("easy", { difficulty: "beginner" }), ex("level-1"), ex("level-2")]
    expect(prepOnlyIds(library, squatWeek, rules, { exemptIds: new Set(["easy"]) }).size).toBe(0)
  })

  it("leaves mobility drills to the floor-free rule when the coach asked for them", () => {
    const library = [ex("stretch", { difficulty: "beginner", category: ["mobility"] }), ex("easy", { difficulty: "beginner" }), ex("l1"), ex("l2")]
    expect([...prepOnlyIds(library, squatWeek, { floor: "intermediate", capFiller: false })]).toEqual(["easy"])
  })

  it("flags nothing when there is no floor and no cap", () => {
    const library = [ex("easy", { difficulty: "beginner" }), ex("stretch", { category: ["mobility"] })]
    expect(prepOnlyIds(library, squatWeek, { floor: null, capFiller: false }).size).toBe(0)
  })
})

describe("formatLibraryWithPrepOnly", () => {
  it("marks only the flagged rows", () => {
    const rows = JSON.parse(formatLibraryWithPrepOnly([ex("a"), ex("b")], new Set(["b"])))
    expect(rows[0].prep_only).toBeUndefined()
    expect(rows[1].prep_only).toBe(true)
  })
})

describe("findWorkingSlotMisses", () => {
  const w = week([slot("s1", "primary_compound", "squat"), slot("s2", "warm_up", "squat"), slot("s3", "accessory", "hinge")])
  const picks = [
    { slot_id: "s1", exercise_id: "easy", exercise_name: "Easy squat", notes: null },
    { slot_id: "s2", exercise_id: "easy-2", exercise_name: "Easy warm-up", notes: null },
    { slot_id: "s3", exercise_id: "level", exercise_name: "Level hinge", notes: null },
  ]

  it("reports a flagged exercise in a working slot, and not one in a warm-up", () => {
    const misses = findWorkingSlotMisses(picks, w, new Set(["easy", "easy-2"]))
    expect(misses).toEqual([{ slot_id: "s1", role: "primary_compound", exercise_id: "easy", exercise_name: "Easy squat" }])
    expect(buildMissFeedback(misses)).toContain("s1")
    expect(buildMissFeedback(misses)).toContain("Easy squat")
  })

  it("reports nothing when no pick is flagged", () => {
    expect(findWorkingSlotMisses(picks, w, new Set())).toEqual([])
    expect(buildMissFeedback([])).toBe("")
  })
})

describe("the prompts that go with it", () => {
  it("no longer hand the analyzer a score cap the library's scale cannot meet", async () => {
    const { PROFILE_ANALYZER_PROMPT } = await import("../prompts.js")
    expect(PROFILE_ANALYZER_PROMPT).toContain("max_score = 10")
    expect(PROFILE_ANALYZER_PROMPT).not.toMatch(/max_score = [46]\b/)
  })

  // 2026-12-01 replay: a "MOBILITY BLOCK" preset ending "Do not add strength, power, or conditioning slots"
  // turned 2 of 3 whole sessions into activation and cool-down slots until this sentence was added.
  it("tell the architect a mobility block never replaces the exercises the coach listed", async () => {
    const { PROGRAM_ARCHITECT_PROMPT } = await import("../prompts.js")
    expect(PROGRAM_ARCHITECT_PROMPT).toContain("is a working slot and stays one, whatever else the instructions say")
    expect(PROGRAM_ARCHITECT_PROMPT).toContain("It never turns the whole session into mobility work")
  })
})

describe("shouldRetryForMisses", () => {
  it("tolerates one miss in ten working slots and retries past that", () => {
    expect(shouldRetryForMisses(0, 10)).toBe(false)
    expect(shouldRetryForMisses(1, 10)).toBe(false)
    expect(shouldRetryForMisses(2, 10)).toBe(true)
    expect(shouldRetryForMisses(1, 5)).toBe(true)
    expect(shouldRetryForMisses(2, 20)).toBe(false)
    expect(shouldRetryForMisses(3, 20)).toBe(true)
  })
})
