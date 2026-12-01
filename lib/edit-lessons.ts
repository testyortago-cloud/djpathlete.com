// TWIN FILE. functions/src/ai/edit-lessons.ts and lib/edit-lessons.ts are the same file, byte for byte, because
// functions/ cannot import lib/. __tests__/lib/edit-lessons-twin.test.ts fails when they differ. Change both.
//
// What a coach's changes to AI programs (program_exercise_edits) teach the generator. The generator reads these
// lessons on every run; Settings > AI Program Policy shows the same ones, so the page never claims a lesson the
// generator does not use.
//
// Lessons are soft. They mark and re-rank exercises; they never remove one. The coach's Blocked list is the only
// hard "never". Difficulty is deliberately not learned here: code sets it from the athlete's recorded level
// (working-slots.ts), and learning it as well would correct twice.

export type EditAction = "removed" | "added" | "changed"
/** How the exercise left the program: one at a time, or with its whole day or week. */
export type EditSource = "single" | "clear_day" | "delete_week"

export interface LessonEdit {
  exercise_id: string
  action: EditAction
  /** The AI placed this exercise. Removing one the coach added themselves is not a verdict on the AI. */
  ai_pick: boolean
  program_id: string | null
  client_id: string | null
  slot_role: string | null
  source: EditSource
}

export interface LessonExercise {
  name: string
  category: readonly string[]
  equipment_required: readonly string[]
}

export interface LessonItem {
  exercise_id: string
  name: string
  /** How many different programs the coach took it out of (avoid) or put it into (prefer). */
  programs: number
}

export interface Tendency {
  direction: "takes_out" | "puts_in"
  /** A category from the exercise library, or "no_equipment" / "loaded". */
  kind: string
  removed: number
  added: number
}

export interface EditLessons {
  avoid: LessonItem[]
  prefer: LessonItem[]
  /** The avoid list's strongest entries: worth offering the coach a hard block. */
  blockSuggestions: LessonItem[]
  tendencies: Tendency[]
}

export const AVOID_MIN_PROGRAMS = 2
export const PREFER_MIN_PROGRAMS = 2
export const BLOCK_MIN_PROGRAMS = 3

/** Below these totals the mix of removals against additions is noise. */
const TENDENCY_MIN_REMOVED_TOTAL = 20
const TENDENCY_MIN_ADDED_TOTAL = 10
const TENDENCY_MIN_REMOVED = 8
const TENDENCY_MIN_ADDED = 5
/** A kind's share on one side must be at least this many times its share on the other. */
const TENDENCY_MIN_TILT = 2
const MAX_TENDENCIES = 6

/** Removing a warm-up drill says nothing about what belongs in a working slot. */
const PREP_ROLES = new Set(["warm_up", "activation", "cool_down"])

/**
 * One program, as far as the log can tell. A deleted program nulls program_id, so its rows fall back to the
 * client, and rows with neither share one bucket: they can never look like several programs.
 */
function programKey(edit: LessonEdit): string {
  return edit.program_id ?? (edit.client_id ? `client:${edit.client_id}` : "unknown")
}

/** The kinds an exercise counts towards: each of its categories, and whether it needs equipment. */
export function kindsOf(exercise: Pick<LessonExercise, "category" | "equipment_required">): string[] {
  return [...new Set(exercise.category), exercise.equipment_required.length === 0 ? "no_equipment" : "loaded"]
}

/** A kind in words a coach and a model both read the same way. */
export function kindLabel(kind: string): string {
  if (kind === "no_equipment") return "exercises that need no equipment"
  if (kind === "loaded") return "exercises that use equipment"
  return `${kind.replace(/_/g, " ")} exercises`
}

function byProgramsThenName(a: LessonItem, b: LessonItem): number {
  return b.programs - a.programs || a.name.localeCompare(b.name)
}

/**
 * The lessons in a coach's edits. `exercises` is every exercise that can still be picked; an edit to one that is
 * not in it (deleted, or switched off) teaches nothing and is skipped.
 */
export function lessonsFrom(edits: readonly LessonEdit[], exercises: ReadonlyMap<string, LessonExercise>): EditLessons {
  const removedFrom = new Map<string, Set<string>>()
  const addedTo = new Map<string, Set<string>>()
  const removedKinds = new Map<string, number>()
  const addedKinds = new Map<string, number>()
  let removedTotal = 0
  let addedTotal = 0

  for (const edit of edits) {
    const exercise = exercises.get(edit.exercise_id)
    if (!exercise) continue
    if (edit.action === "added") {
      addedTo.set(edit.exercise_id, (addedTo.get(edit.exercise_id) ?? new Set<string>()).add(programKey(edit)))
      addedTotal++
      for (const kind of kindsOf(exercise)) addedKinds.set(kind, (addedKinds.get(kind) ?? 0) + 1)
      continue
    }
    if (edit.action !== "removed" || !edit.ai_pick) continue
    // Only a pick taken out on its own names the exercise. A cleared day rejects the day.
    if (edit.source === "single") {
      removedFrom.set(edit.exercise_id, (removedFrom.get(edit.exercise_id) ?? new Set<string>()).add(programKey(edit)))
    }
    // A deleted week is a shorter program, not a verdict on what was in it.
    if (edit.source !== "delete_week" && !PREP_ROLES.has(edit.slot_role ?? "")) {
      removedTotal++
      for (const kind of kindsOf(exercise)) removedKinds.set(kind, (removedKinds.get(kind) ?? 0) + 1)
    }
  }

  const avoid: LessonItem[] = []
  const prefer: LessonItem[] = []
  for (const id of new Set([...removedFrom.keys(), ...addedTo.keys()])) {
    const removed = removedFrom.get(id)?.size ?? 0
    const added = addedTo.get(id)?.size ?? 0
    const item = { exercise_id: id, name: exercises.get(id)!.name }
    // The coach also puts this one in: the removals were about those programs, not the exercise.
    if (removed >= AVOID_MIN_PROGRAMS && added === 0) avoid.push({ ...item, programs: removed })
    else if (added >= PREFER_MIN_PROGRAMS && added > removed) prefer.push({ ...item, programs: added })
  }
  avoid.sort(byProgramsThenName)
  prefer.sort(byProgramsThenName)

  const tendencies: Array<Tendency & { tilt: number }> = []
  if (removedTotal >= TENDENCY_MIN_REMOVED_TOTAL && addedTotal >= TENDENCY_MIN_ADDED_TOTAL) {
    for (const kind of new Set([...removedKinds.keys(), ...addedKinds.keys()])) {
      const removed = removedKinds.get(kind) ?? 0
      const added = addedKinds.get(kind) ?? 0
      // +1 / +2 keeps a kind the coach never added from dividing by zero.
      const removedShare = (removed + 1) / (removedTotal + 2)
      const addedShare = (added + 1) / (addedTotal + 2)
      if (removed >= TENDENCY_MIN_REMOVED && removedShare / addedShare >= TENDENCY_MIN_TILT) {
        tendencies.push({ direction: "takes_out", kind, removed, added, tilt: removedShare / addedShare })
      } else if (added >= TENDENCY_MIN_ADDED && addedShare / removedShare >= TENDENCY_MIN_TILT) {
        tendencies.push({ direction: "puts_in", kind, removed, added, tilt: addedShare / removedShare })
      }
    }
  }
  tendencies.sort((a, b) => b.tilt - a.tilt || a.kind.localeCompare(b.kind))

  return {
    avoid,
    prefer,
    blockSuggestions: avoid.filter((item) => item.programs >= BLOCK_MIN_PROGRAMS),
    tendencies: tendencies.slice(0, MAX_TENDENCIES).map(({ tilt: _tilt, ...tendency }) => tendency),
  }
}
