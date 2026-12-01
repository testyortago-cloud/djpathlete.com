// What may fill a WORKING slot (everything except warm-up, activation and cool-down).
//
// Why (prod program_exercise_edits, 2026-11-09 to 2026-11-30, 16 AI programs): on the days the coach edited he
// took out 54% of the AI's picks. Every client was intermediate, advanced or elite, yet 57% of the picks were
// beginner-tier, and 84% of the pure mobility/flexibility drills were removed. Two causes, both fixed here:
//
// 1. The difficulty ceiling compared difficulty_score with 4 (weeks 1-2) and 6 (week 3+) at the athlete's top
//    tier. The library's scores follow the tier (beginner <= 4, intermediate 5-6, advanced 7+), so an
//    intermediate athlete could only get beginner exercises in weeks 1-2 and an elite athlete never got an
//    advanced one. difficultyCeilingFor() caps by tier only.
// 2. Nothing pulled a working slot up to the athlete's level. prepOnlyIds() marks the exercises that are too
//    easy for this athlete, and the pure mobility drills, so the selector keeps them to warm-up, activation and
//    cool-down slots. The mark is on the library row, where the selector reads it.
import type { AssignedExercise, CompressedExercise, DifficultyCeilingWeek, ExerciseSlot, ProgramWeek } from "./types.js"

const TIERS = ["beginner", "intermediate", "advanced"] as const
export type Tier = (typeof TIERS)[number]

/** Slots that prepare or restore. Every other role is training. */
export const PREP_ROLES: ReadonlySet<ExerciseSlot["role"]> = new Set(["warm_up", "activation", "cool_down"])

/** difficulty_score runs 1-10, so this is "no cap inside the tier". */
const NO_SCORE_CAP = 10

/** Unused at-level exercises wanted per working slot before easier ones are let back in. */
const SPARES_PER_WORKING_SLOT = 2

/** Share of working slots that may hold a marked exercise before the selector is sent back. */
const MISS_TOLERANCE = 0.1

function tierIndex(tier: string | null | undefined): number {
  return TIERS.indexOf(tier as Tier)
}

/** The athlete's recorded level as a ceiling tier. Elite has no tier of its own in the library. */
function ceilingTierFor(clientLevel: string): Tier {
  return clientLevel === "beginner" ? "beginner" : clientLevel === "intermediate" ? "intermediate" : "advanced"
}

/** One ceiling per week: the athlete's own tier, with no score cap inside it. */
export function difficultyCeilingFor(clientLevel: string, weekNumbers: readonly number[]): DifficultyCeilingWeek[] {
  const max_tier = ceilingTierFor(clientLevel)
  return weekNumbers.map((week_number) => ({ week_number, max_tier, max_score: NO_SCORE_CAP }))
}

/**
 * The lowest tier a working slot should hold, or null for no floor.
 *
 * Takes the RECORDED level, never a default: a floor raises difficulty, and a guess must not do that. An
 * athlete still learning to move ("learning") gets no floor whatever their level says.
 */
export function floorTierFor(
  recordedLevel: string | null | undefined,
  movementConfidence: string | null | undefined,
): Tier | null {
  if (movementConfidence === "learning") return null
  return recordedLevel === "intermediate" || recordedLevel === "advanced" || recordedLevel === "elite"
    ? "intermediate"
    : null
}

/** A pure mobility or flexibility drill: no strength, power, speed or control category beside it. */
export function isFiller(exercise: Pick<CompressedExercise, "category">): boolean {
  return exercise.category.length > 0 && exercise.category.every((c) => c === "mobility" || c === "flexibility")
}

// Allow-list, on purpose. "recovery" and "rest" are in almost every instruction ("full neural recovery
// between sets") and ask for no mobility work, so they are not here. A miss leaves the cap on.
const PREP_WORDS = /\b(mobility|flexibility|stretch(?:es|ing)?|activation|prehab|warm[- ]?ups?|cool[- ]?downs?|movement prep)\b/i

/** Whether the coach's own words ask for mobility, stretching, warm-up or activation work. */
export function asksForPrepWork(coachInstructions: string | null | undefined): boolean {
  return !!coachInstructions && PREP_WORDS.test(coachInstructions)
}

export interface WorkingSlotRules {
  /** Lowest tier for a working slot; null = no floor. */
  floor: Tier | null
  /** Keep pure mobility/flexibility drills out of working slots. */
  capFiller: boolean
}

/**
 * The library exercises the selector may use ONLY in warm-up, activation and cool-down slots this week.
 *
 * A mobility drill is marked when the cap is on, whatever its tier. Any other exercise is marked when it is
 * below the floor, unless its movement pattern has too few unused at-level exercises left for this week's
 * working slots: then that pattern's easier exercises are released, so the selector is never asked for
 * something the library cannot give. avoidIds are the exercises earlier weeks already used.
 */
export function prepOnlyIds(
  library: readonly CompressedExercise[],
  week: ProgramWeek,
  rules: WorkingSlotRules,
  options: { avoidIds?: ReadonlySet<string>; exemptIds?: ReadonlySet<string> } = {},
): Set<string> {
  const flagged = new Set<string>()
  if (!rules.floor && !rules.capFiller) return flagged
  const floorIdx = rules.floor ? tierIndex(rules.floor) : -1

  const slotsByPattern = new Map<string, number>()
  for (const day of week.days) {
    for (const s of day.slots) {
      if (!PREP_ROLES.has(s.role)) slotsByPattern.set(s.movement_pattern, (slotsByPattern.get(s.movement_pattern) ?? 0) + 1)
    }
  }

  const atLevelByPattern = new Map<string, number>()
  const belowFloor: CompressedExercise[] = []
  for (const e of library) {
    if (options.exemptIds?.has(e.id)) continue
    if (isFiller(e)) {
      if (rules.capFiller) flagged.add(e.id)
      continue
    }
    const idx = tierIndex(e.difficulty)
    // An unknown tier is never called too easy.
    if (floorIdx !== -1 && idx !== -1 && idx < floorIdx) {
      belowFloor.push(e)
    } else if (e.movement_pattern && !options.avoidIds?.has(e.id)) {
      atLevelByPattern.set(e.movement_pattern, (atLevelByPattern.get(e.movement_pattern) ?? 0) + 1)
    }
  }

  for (const e of belowFloor) {
    const needed = (slotsByPattern.get(e.movement_pattern ?? "") ?? 0) * SPARES_PER_WORKING_SLOT
    const short = needed > 0 && (atLevelByPattern.get(e.movement_pattern ?? "") ?? 0) < needed
    if (!short) flagged.add(e.id)
  }
  return flagged
}

/**
 * The selector's library JSON, with "prep_only": true on the marked rows and, where the coach's edit history says
 * so, "coach": "avoid" or "coach": "prefer" with "coach_programs" (how many programs stand behind it) and, for an
 * avoid that came from one kind of slot, "coach_scope" (edit-learning.ts).
 */
export function formatLibraryWithPrepOnly(
  library: readonly CompressedExercise[],
  prepOnly: ReadonlySet<string>,
  coachMarks?: ReadonlyMap<string, { mark: "avoid" | "prefer"; programs: number; scope?: "main" | "prep" }>,
): string {
  return JSON.stringify(
    library.map((e) => {
      const coach = coachMarks?.get(e.id)
      if (!prepOnly.has(e.id) && !coach) return e
      return {
        ...e,
        ...(prepOnly.has(e.id) ? { prep_only: true } : {}),
        ...(coach
          ? { coach: coach.mark, coach_programs: coach.programs, ...(coach.scope ? { coach_scope: coach.scope } : {}) }
          : {}),
      }
    }),
  )
}

export interface WorkingSlotMiss {
  slot_id: string
  role: ExerciseSlot["role"]
  exercise_id: string
  exercise_name: string
}

/** Working slots the selector filled with a prep-only exercise. */
export function findWorkingSlotMisses(
  assignments: readonly AssignedExercise[],
  week: ProgramWeek,
  prepOnly: ReadonlySet<string>,
): WorkingSlotMiss[] {
  if (prepOnly.size === 0) return []
  const roleBySlot = new Map<string, ExerciseSlot["role"]>()
  for (const day of week.days) for (const s of day.slots) roleBySlot.set(s.slot_id, s.role)
  const misses: WorkingSlotMiss[] = []
  for (const a of assignments) {
    const role = roleBySlot.get(a.slot_id)
    if (!role || PREP_ROLES.has(role) || !prepOnly.has(a.exercise_id)) continue
    misses.push({ slot_id: a.slot_id, role, exercise_id: a.exercise_id, exercise_name: a.exercise_name })
  }
  return misses
}

/** Slots that are not warm-up, activation or cool-down. (dedup-verify's countWorkingSlots also counts activation.) */
export function countNonPrepSlots(week: ProgramWeek): number {
  return week.days.reduce((n, d) => n + d.slots.filter((s) => !PREP_ROLES.has(s.role)).length, 0)
}

/** A stray miss is cheaper to leave than a whole new selector call; more than one in ten is not. */
export function shouldRetryForMisses(missCount: number, workingSlots: number): boolean {
  return missCount > Math.floor(workingSlots * MISS_TOLERANCE)
}

/** Retry text for the selector, or "" when there is nothing to fix. */
export function buildMissFeedback(misses: readonly WorkingSlotMiss[]): string {
  if (misses.length === 0) return ""
  return (
    `PREP-ONLY EXERCISES IN WORKING SLOTS — these slots got an exercise marked "prep_only": true, which may only fill warm_up, activation and cool_down slots:\n` +
    misses.map((m) => `- ${m.slot_id} (${m.role}): ${m.exercise_name}`).join("\n") +
    `\n\nReplace each with an exercise that is NOT marked prep_only and still matches the slot's movement_pattern, target_muscles and role.`
  )
}
