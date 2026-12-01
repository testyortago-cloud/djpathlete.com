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
//
// Lessons carry their context (2026-12-01, the owner: "it should be smart enough to decide what exercise is
// best", not "he removed it, so never again"). An exercise taken out for two elite athletes says little about a
// beginner's program, and one taken out of warm-ups says little about main work. So an edit counts for the next
// program only when it was made for an athlete at the same level (or the level is unknown on either side), and an
// avoid mark says which kind of slot it came from when the log knows. Putting an exercise back into a program for
// an athlete at that level cancels its avoid mark.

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
  /** The experience level of the client the program was made for, when it is known. */
  client_level?: string | null
}

/** Who the next program is for. With no level, every edit counts. */
export interface LessonContext {
  level?: string | null
}

/**
 * Advanced and elite athletes are one band: what is too easy, or wrong, for one is the same call for the other.
 * Null when the level is missing or not one of the four.
 */
export type LevelBand = "beginner" | "intermediate" | "advanced"
export function levelBand(level: string | null | undefined): LevelBand | null {
  if (level === "beginner" || level === "intermediate") return level
  if (level === "advanced" || level === "elite") return "advanced"
  return null
}

/**
 * Whether an edit says something about a program for an athlete in `band`. An unknown level on either side
 * counts: there is nothing to tell the two apart by.
 */
export function appliesToBand(edit: Pick<LessonEdit, "client_level">, band: LevelBand | null): boolean {
  const editBand = levelBand(edit.client_level)
  return band === null || editBand === null || editBand === band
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
  /**
   * For an avoid, when every removal came from one kind of slot: "main" (any slot that is not warm-up, activation
   * or cool-down) or "prep" (those three). Absent when they were mixed, or the log did not record the slot.
   */
  scope?: "main" | "prep"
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
/**
 * Taken out of this many programs, for athletes of at least two level bands, and never put in: the coach does not
 * want the exercise, whoever the athlete is. It is then avoided at every level.
 */
export const EVERY_LEVEL_MIN_PROGRAMS = 3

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

type SlotKind = "main" | "prep" | "unknown"

function slotKind(role: string | null): SlotKind {
  return role === null ? "unknown" : PREP_ROLES.has(role) ? "prep" : "main"
}

/** One kind of slot across every removal, or nothing to say. */
function scopeOf(kinds: Iterable<SlotKind>): "main" | "prep" | undefined {
  const seen = new Set(kinds)
  if (seen.size !== 1) return undefined
  const [only] = seen
  return only === "unknown" ? undefined : only
}

/**
 * The lessons in a coach's edits, for a program for the athlete in `context`. `exercises` is every exercise that
 * can still be picked; an edit to one that is not in it (deleted, or switched off) teaches nothing and is skipped.
 */
export function lessonsFrom(
  edits: readonly LessonEdit[],
  exercises: ReadonlyMap<string, LessonExercise>,
  context: LessonContext = {},
): EditLessons {
  const band = levelBand(context.level)
  // What counts for this athlete: exercise -> program -> the kind of slot it came out of.
  const removedFrom = new Map<string, Map<string, SlotKind>>()
  const addedTo = new Map<string, Set<string>>()
  // Every level, for the "whoever the athlete is" rule.
  const removedAtEveryLevel = new Map<string, { programs: Set<string>; bands: Set<LevelBand> }>()
  const addedAtAnyLevel = new Set<string>()
  const removedKinds = new Map<string, number>()
  const addedKinds = new Map<string, number>()
  let removedTotal = 0
  let addedTotal = 0

  for (const edit of edits) {
    const exercise = exercises.get(edit.exercise_id)
    if (!exercise) continue
    const applies = appliesToBand(edit, band)
    if (edit.action === "added") {
      addedAtAnyLevel.add(edit.exercise_id)
      if (!applies) continue
      addedTo.set(edit.exercise_id, (addedTo.get(edit.exercise_id) ?? new Set<string>()).add(programKey(edit)))
      addedTotal++
      for (const kind of kindsOf(exercise)) addedKinds.set(kind, (addedKinds.get(kind) ?? 0) + 1)
      continue
    }
    if (edit.action !== "removed" || !edit.ai_pick) continue
    // Only a pick taken out on its own names the exercise. A cleared day rejects the day.
    if (edit.source === "single") {
      const program = programKey(edit)
      const everywhere = removedAtEveryLevel.get(edit.exercise_id) ?? {
        programs: new Set<string>(),
        bands: new Set<LevelBand>(),
      }
      everywhere.programs.add(program)
      const editBand = levelBand(edit.client_level)
      if (editBand) everywhere.bands.add(editBand)
      removedAtEveryLevel.set(edit.exercise_id, everywhere)
      if (applies) {
        const programs = removedFrom.get(edit.exercise_id) ?? new Map<string, SlotKind>()
        const kind = slotKind(edit.slot_role)
        const before = programs.get(program)
        // Two removals in one program from different kinds of slot: no single kind to report.
        programs.set(program, before === undefined || before === kind ? kind : "unknown")
        removedFrom.set(edit.exercise_id, programs)
      }
    }
    // A deleted week is a shorter program, not a verdict on what was in it.
    if (applies && edit.source !== "delete_week" && !PREP_ROLES.has(edit.slot_role ?? "")) {
      removedTotal++
      for (const kind of kindsOf(exercise)) removedKinds.set(kind, (removedKinds.get(kind) ?? 0) + 1)
    }
  }

  const avoid: LessonItem[] = []
  const prefer: LessonItem[] = []
  for (const id of new Set([...removedAtEveryLevel.keys(), ...addedTo.keys()])) {
    const removedPrograms = removedFrom.get(id)
    const removed = removedPrograms?.size ?? 0
    const added = addedTo.get(id)?.size ?? 0
    const item = { exercise_id: id, name: exercises.get(id)!.name }
    const everywhere = removedAtEveryLevel.get(id)
    const atEveryLevel =
      !!everywhere &&
      everywhere.programs.size >= EVERY_LEVEL_MIN_PROGRAMS &&
      everywhere.bands.size >= 2 &&
      !addedAtAnyLevel.has(id)
    // The coach also puts this one in for athletes like this: the removals were about those programs, not the
    // exercise.
    if (removed >= AVOID_MIN_PROGRAMS && added === 0) {
      const scope = scopeOf(removedPrograms!.values())
      avoid.push({ ...item, programs: removed, ...(scope ? { scope } : {}) })
    } else if (atEveryLevel) {
      avoid.push({ ...item, programs: everywhere.programs.size })
    } else if (added >= PREFER_MIN_PROGRAMS && added > removed) {
      prefer.push({ ...item, programs: added })
    }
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
