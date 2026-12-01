import { getSupabase } from "../lib/supabase.js"
import {
  kindLabel,
  kindsOf,
  lessonsFrom,
  type EditLessons,
  type EditSource,
  type LessonEdit,
  type LessonExercise,
} from "./edit-lessons.js"

// What the generator learns from the coach's own changes to AI programs (program_exercise_edits, migrations
// 00296 and 00303). The owner, 2026-10-31: log how often Darren changes an exercise, and have the generator learn
// from it.
//
// Soft, like favourites: scores and marks, never a filter. Injury, equipment, difficulty and Blocked still decide
// what is allowed; the coach's Blocked list is the hard "never".
//
// Until 2026-12-01 the lesson was one score term per exercise id, and the selector never saw it: a program built
// two days after the first edits still held 30 exercises the coach had already taken out elsewhere. The rules
// that turn edits into lessons now live in edit-lessons.ts (shared with the settings page); this file reads the
// rows and turns the lessons into what the generator uses: shortlist scores, marks on the library rows the
// selector reads, and one short note.

/** TWIN of EDIT_LEARNING_DAYS in lib/db/program-exercise-edits.ts: the settings card counts the same window. */
export const EDIT_LEARNING_DAYS = 180

/** Per time the coach took out an exercise the AI had placed. */
export const REMOVED_PENALTY = 15
export const MAX_REMOVED_PENALTY = 45
/** Per time the coach put an exercise into an AI program. */
export const ADDED_BOOST = 10
export const MAX_ADDED_BOOST = 30
/** Per kind of exercise (edit-lessons.ts tendencies) the coach takes out, or puts in, more than the other. */
export const TENDENCY_PENALTY = 8
export const MAX_TENDENCY_PENALTY = 16
export const TENDENCY_BOOST = 5
export const MAX_TENDENCY_BOOST = 10

export interface EditRow {
  exercise_id: string
  action: "removed" | "added" | "changed"
  ai_pick: boolean
  /** Absent on rows read before migration 00303; those were all single removals. */
  source?: EditSource
}

/**
 * Score adjustment per exercise. Removing one the coach had added themselves teaches nothing about the AI, and
 * neither does a pick that went out with its whole day or week.
 */
export function editScoresFrom(rows: readonly EditRow[]): Map<string, number> {
  const removed = new Map<string, number>()
  const added = new Map<string, number>()
  for (const r of rows) {
    if (r.action === "removed" && r.ai_pick && (r.source ?? "single") === "single") {
      removed.set(r.exercise_id, (removed.get(r.exercise_id) ?? 0) + 1)
    }
    if (r.action === "added") added.set(r.exercise_id, (added.get(r.exercise_id) ?? 0) + 1)
  }
  const scores = new Map<string, number>()
  for (const id of new Set([...removed.keys(), ...added.keys()])) {
    const score =
      Math.min((added.get(id) ?? 0) * ADDED_BOOST, MAX_ADDED_BOOST) -
      Math.min((removed.get(id) ?? 0) * REMOVED_PENALTY, MAX_REMOVED_PENALTY)
    if (score !== 0) scores.set(id, score)
  }
  return scores
}

type LibraryExercise = LessonExercise & { id: string }

/** What an exercise's kinds add to its shortlist score. */
export function tendencyScore(
  exercise: Pick<LessonExercise, "category" | "equipment_required">,
  lessons: EditLessons,
): number {
  if (lessons.tendencies.length === 0) return 0
  const kinds = new Set(kindsOf(exercise))
  let takenOut = 0
  let putIn = 0
  for (const t of lessons.tendencies) {
    if (!kinds.has(t.kind)) continue
    if (t.direction === "takes_out") takenOut++
    else putIn++
  }
  return (
    Math.min(putIn * TENDENCY_BOOST, MAX_TENDENCY_BOOST) - Math.min(takenOut * TENDENCY_PENALTY, MAX_TENDENCY_PENALTY)
  )
}

export type CoachMark = "avoid" | "prefer"

export interface CoachEditLearning {
  /** Shortlist score per exercise id: the per-exercise history plus its kinds. */
  scores: Map<string, number>
  lessons: EditLessons
}

export function learningFrom(rows: readonly LessonEdit[], library: readonly LibraryExercise[]): CoachEditLearning {
  const lessons = lessonsFrom(rows, new Map(library.map((e) => [e.id, e])))
  const scores = editScoresFrom(rows)
  for (const exercise of library) {
    const kinds = tendencyScore(exercise, lessons)
    if (kinds !== 0) scores.set(exercise.id, (scores.get(exercise.id) ?? 0) + kinds)
  }
  return { scores, lessons }
}

/**
 * The marks the selector reads on library rows. An exercise the coach named, pooled or set as a staple for this
 * program is never marked "avoid": this program's own instruction outranks the history.
 */
export function coachMarksFor(lessons: EditLessons, exemptIds: ReadonlySet<string>): Map<string, CoachMark> {
  const marks = new Map<string, CoachMark>()
  for (const item of lessons.avoid) if (!exemptIds.has(item.exercise_id)) marks.set(item.exercise_id, "avoid")
  for (const item of lessons.prefer) marks.set(item.exercise_id, "prefer")
  return marks
}

/** The tendencies in words, for the selector's request. "" when there are none. */
export function formatLessonsNote(lessons: EditLessons): string {
  const takesOut = lessons.tendencies.filter((t) => t.direction === "takes_out").map((t) => kindLabel(t.kind))
  const putsIn = lessons.tendencies.filter((t) => t.direction === "puts_in").map((t) => kindLabel(t.kind))
  if (takesOut.length === 0 && putsIn.length === 0) return ""
  const lines = [`COACH'S EDIT HISTORY (this coach's own changes to AI programs, last ${EDIT_LEARNING_DAYS} days):`]
  if (takesOut.length > 0) lines.push(`- Takes out more than they put in: ${takesOut.join(", ")}.`)
  if (putsIn.length > 0) lines.push(`- Puts in more than they take out: ${putsIn.join(", ")}.`)
  lines.push(
    "Use this to choose between exercises that fit a working slot equally well. This program's instructions come first.",
  )
  return "\n\n" + lines.join("\n")
}

/** How many picks carry each mark. Reported, never retried: the marks are soft. */
export function countMarkedPicks(
  assignments: ReadonlyArray<{ exercise_id: string }>,
  marks: ReadonlyMap<string, CoachMark>,
): { avoid: number; prefer: number } {
  let avoid = 0
  let prefer = 0
  for (const a of assignments) {
    const mark = marks.get(a.exercise_id)
    if (mark === "avoid") avoid++
    else if (mark === "prefer") prefer++
  }
  return { avoid, prefer }
}

/**
 * The requesting coach's edits over the learning window, newest first. Empty on failure: a missing lesson must
 * never fail a generation. Pass the result to learningFrom once the exercise library is loaded.
 */
export async function getCoachEditRowsFromFn(coachId: string, now = new Date()): Promise<LessonEdit[]> {
  const since = new Date(now.getTime() - EDIT_LEARNING_DAYS * 86_400_000).toISOString()
  const { data, error } = await getSupabase()
    .from("program_exercise_edits")
    .select("exercise_id, action, ai_pick, program_id, client_id, slot_role, source")
    .eq("coach_id", coachId)
    // Only rows a lesson can use. Set/rep changes and deleted weeks teach nothing here, and a deleted week
    // writes one row per pick, so leaving them in would push real removals out of the 1000-row window.
    .in("action", ["removed", "added"])
    .neq("source", "delete_week")
    .gte("created_at", since)
    // ponytail: the newest 1000 changes only (PostgREST's row cap). Page through if one coach ever passes it.
    .order("created_at", { ascending: false })
    .limit(1000)
  if (error) {
    console.warn("[edit-learning] read failed:", error.message)
    return []
  }
  return (data ?? []) as LessonEdit[]
}
