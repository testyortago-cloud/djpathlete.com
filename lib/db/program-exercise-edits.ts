// The exercise change log: what a coach takes out of, puts into, or changes in an AI-generated program
// (migrations 00296 and 00303). The generator learns from it (functions/src/ai/edit-learning.ts); Settings > AI
// Program Policy shows it. Service role only; every read is by coach_id.
import { createServiceRoleClient } from "@/lib/supabase"
import {
  lessonsFrom,
  type EditAction,
  type EditLessons,
  type EditSource,
  type LessonExercise,
  type LessonItem,
} from "@/lib/edit-lessons"

export type ExerciseEditAction = EditAction

/** The prescription fields a coach changed on an AI pick: { reps: { from: "10", to: "6" } }. */
export type ExerciseEditChanges = Record<string, { from: unknown; to: unknown }>

export interface ExerciseEditInput {
  businessId: string
  coachId: string
  programId: string
  exerciseId: string
  action: ExerciseEditAction
  /** The row had a slot_role: the AI placed it. */
  aiPick: boolean
  weekNumber: number | null
  dayOfWeek: number | null
  /** The slot the AI had filled. Absent for an exercise the coach added. */
  slotRole?: string | null
  /** For "changed": what the coach changed. */
  changes?: ExerciseEditChanges | null
}

type Supabase = ReturnType<typeof createServiceRoleClient>

/**
 * The client an AI program was generated for, or `false` for a hand-built program. Hand-built programs are the
 * coach's own work, not a verdict on the AI, so nothing about them is logged.
 */
async function aiProgramClientId(supabase: Supabase, programId: string): Promise<string | null | false> {
  const { data: program, error } = await supabase
    .from("programs")
    .select("is_ai_generated, ai_generation_params")
    .eq("id", programId)
    .maybeSingle()
  if (error) throw error
  if (!program?.is_ai_generated) return false
  const clientId = (program.ai_generation_params as { request?: { client_id?: unknown } } | null)?.request?.client_id
  return typeof clientId === "string" ? clientId : null
}

/**
 * Logs one change, if the program is AI-generated. An "added" exercise that is already elsewhere in the program
 * is skipped: the builder's duplicate and copy buttons add through the same route, and a copy is not a new
 * choice. Returns whether a row was written.
 */
export async function logExerciseEdit(input: ExerciseEditInput): Promise<boolean> {
  const supabase = createServiceRoleClient()
  const clientId = await aiProgramClientId(supabase, input.programId)
  if (clientId === false) return false
  if (input.action === "added") {
    const { count, error: countError } = await supabase
      .from("program_exercises")
      .select("id", { count: "exact", head: true })
      .eq("program_id", input.programId)
      .eq("exercise_id", input.exerciseId)
    if (countError) throw countError
    // The row just added is one of them.
    if ((count ?? 0) > 1) return false
  }
  const { error } = await supabase.from("program_exercise_edits").insert({
    business_id: input.businessId,
    coach_id: input.coachId,
    program_id: input.programId,
    client_id: clientId,
    exercise_id: input.exerciseId,
    action: input.action,
    ai_pick: input.aiPick,
    week_number: input.weekNumber,
    day_of_week: input.dayOfWeek,
    slot_role: input.slotRole ?? null,
    changes: input.changes ?? null,
  })
  if (error) throw error
  return true
}

/** One row a cleared day or a deleted week took out. */
export interface BulkRemovedRow {
  exercise_id: string
  slot_role: string | null
  week_number: number
  day_of_week: number
}

/**
 * Logs the AI picks that went out with a cleared day or a deleted week, one row each, if the program is
 * AI-generated. The coach's own additions are skipped: clearing your own work is not a verdict on the AI.
 * Returns how many rows were written.
 */
export async function logBulkRemoval(input: {
  businessId: string
  coachId: string
  programId: string
  source: Exclude<EditSource, "single">
  rows: readonly BulkRemovedRow[]
}): Promise<number> {
  const aiPicks = input.rows.filter((r) => r.slot_role !== null)
  if (aiPicks.length === 0) return 0
  const supabase = createServiceRoleClient()
  const clientId = await aiProgramClientId(supabase, input.programId)
  if (clientId === false) return 0
  const { error } = await supabase.from("program_exercise_edits").insert(
    aiPicks.map((r) => ({
      business_id: input.businessId,
      coach_id: input.coachId,
      program_id: input.programId,
      client_id: clientId,
      exercise_id: r.exercise_id,
      action: "removed",
      ai_pick: true,
      week_number: r.week_number,
      day_of_week: r.day_of_week,
      slot_role: r.slot_role,
      source: input.source,
    })),
  )
  if (error) throw error
  return aiPicks.length
}

/** How far back the generator learns, and what the settings card counts. Twin: functions/src/ai/edit-learning.ts. */
export const EDIT_LEARNING_DAYS = 180

export interface ExerciseEditCount {
  exercise_id: string
  name: string
  count: number
}

export interface RecentEdit {
  created_at: string
  action: ExerciseEditAction
  source: EditSource
  /** null for a cleared day or a deleted week, which is one line for all of its exercises. */
  exercise: string | null
  /** AI picks in this line: 1, or how many went out with the day or week. */
  count: number
  /** For "changed": "reps 10 → 6, sets 3 → 4". */
  detail: string | null
  program: string | null
  week_number: number | null
  day_of_week: number | null
}

/** What one generated program did with the lessons (ai_generation_log.output_summary.lessons). */
export interface LessonUse {
  created_at: string
  program: string | null
  avoid_marked: number
  prefer_marked: number
  avoid_used: number
  prefer_used: number
  tendencies: string[]
  equipment_source: string | null
}

export interface ExerciseEditSummary {
  /** AI picks the coach took out, one at a time. */
  removed: number
  /** Exercises the coach put into AI programs. */
  added: number
  topRemoved: ExerciseEditCount[]
  topAdded: ExerciseEditCount[]
  /** What the generator has learned from these rows: the same rules it applies (lib/edit-lessons.ts). */
  lessons: EditLessons
  recent: RecentEdit[]
}

type EditRow = {
  created_at: string
  action: ExerciseEditAction
  ai_pick: boolean
  exercise_id: string
  program_id?: string | null
  client_id?: string | null
  slot_role?: string | null
  source?: EditSource
  changes?: ExerciseEditChanges | null
  week_number: number | null
  day_of_week: number | null
  exercises: {
    name: string
    category?: string[] | null
    equipment_required?: string[] | null
    is_active?: boolean
  } | null
  programs: { name: string } | null
}

function top(rows: EditRow[], limit: number): ExerciseEditCount[] {
  const counts = new Map<string, ExerciseEditCount>()
  for (const r of rows) {
    const c = counts.get(r.exercise_id) ?? {
      exercise_id: r.exercise_id,
      name: r.exercises?.name ?? "Deleted exercise",
      count: 0,
    }
    c.count++
    counts.set(r.exercise_id, c)
  }
  return [...counts.values()].sort((a, b) => b.count - a.count || a.name.localeCompare(b.name)).slice(0, limit)
}

const CHANGE_LABELS: Record<string, string> = {
  sets: "sets",
  reps: "reps",
  rest_seconds: "rest (s)",
  tempo: "tempo",
  rpe_target: "RPE",
  intensity_pct: "intensity %",
  duration_seconds: "duration (s)",
  technique: "technique",
}

function describeChanges(changes: ExerciseEditChanges | null | undefined): string | null {
  const parts = Object.entries(changes ?? {}).map(
    ([field, { from, to }]) => `${CHANGE_LABELS[field] ?? field} ${from ?? "none"} → ${to ?? "none"}`,
  )
  return parts.length > 0 ? parts.join(", ") : null
}

/**
 * The coach's changes over the learning window: the counts and lessons the generator uses (from `rows`), plus the
 * latest changes of every kind (from `recentRows`, which may hold set/rep changes and deleted weeks that `rows`
 * leaves out).
 */
export function summarizeEdits(rows: EditRow[], recentRows: EditRow[] = rows, limit = 8): ExerciseEditSummary {
  const sourceOf = (r: EditRow): EditSource => r.source ?? "single"
  // Removing an exercise the coach added themselves is not a verdict on the AI; the generator skips it too.
  const aiRemovals = rows.filter((r) => r.action === "removed" && r.ai_pick)
  const removed = aiRemovals.filter((r) => sourceOf(r) === "single")
  const added = rows.filter((r) => r.action === "added")
  const recentAiRemovals = recentRows.filter((r) => r.action === "removed" && r.ai_pick)

  // The generator only picks from active exercises, so only those can carry a lesson.
  const exercises = new Map<string, LessonExercise>()
  for (const r of rows) {
    if (!r.exercises || r.exercises.is_active === false) continue
    exercises.set(r.exercise_id, {
      name: r.exercises.name,
      category: r.exercises.category ?? [],
      equipment_required: r.exercises.equipment_required ?? [],
    })
  }
  const lessons = lessonsFrom(
    rows.map((r) => ({
      exercise_id: r.exercise_id,
      action: r.action,
      ai_pick: r.ai_pick,
      program_id: r.program_id ?? null,
      client_id: r.client_id ?? null,
      slot_role: r.slot_role ?? null,
      source: sourceOf(r),
    })),
    exercises,
  )

  const line = (r: EditRow, over: Partial<RecentEdit> = {}): RecentEdit => ({
    created_at: r.created_at,
    action: r.action,
    source: sourceOf(r),
    exercise: r.exercises?.name ?? "Deleted exercise",
    count: 1,
    detail: null,
    program: r.programs?.name ?? null,
    week_number: r.week_number,
    day_of_week: r.day_of_week,
    ...over,
  })
  // A cleared day or a deleted week is one line, however many AI picks went with it. Its rows were inserted in
  // one statement, so they share a created_at.
  const bulk = new Map<string, RecentEdit>()
  for (const r of recentAiRemovals) {
    const source = sourceOf(r)
    if (source === "single") continue
    const wholeWeek = source === "delete_week"
    const key = [source, r.program_id ?? "", r.created_at, r.week_number, wholeWeek ? "" : r.day_of_week].join("|")
    const existing = bulk.get(key)
    if (existing) existing.count++
    else bulk.set(key, line(r, { exercise: null, ...(wholeWeek ? { day_of_week: null } : {}) }))
  }

  return {
    removed: removed.length,
    added: added.length,
    topRemoved: top(removed, limit),
    topAdded: top(added, limit),
    lessons,
    recent: [
      ...recentAiRemovals.filter((r) => sourceOf(r) === "single").map((r) => line(r)),
      ...recentRows.filter((r) => r.action === "added").map((r) => line(r)),
      ...recentRows.filter((r) => r.action === "changed").map((r) => line(r, { detail: describeChanges(r.changes) })),
      ...bulk.values(),
    ]
      .sort((a, b) => b.created_at.localeCompare(a.created_at))
      .slice(0, 20),
  }
}

const EDIT_SUMMARY_SELECT =
  "created_at, action, ai_pick, exercise_id, program_id, client_id, slot_role, source, changes, week_number, day_of_week, exercises(name, category, equipment_required, is_active), programs(name)"

/** How many of the newest changes, of any kind, the "Your latest changes" list is built from. */
const RECENT_EDIT_ROWS = 80

export async function getExerciseEditSummary(coachId: string, now = new Date()): Promise<ExerciseEditSummary> {
  const supabase = createServiceRoleClient()
  const since = new Date(now.getTime() - EDIT_LEARNING_DAYS * 86_400_000).toISOString()
  const [lessonRows, recentRows] = await Promise.all([
    // The same rows, filter and cap as the generator's read (functions/src/ai/edit-learning.ts), so the lessons
    // shown are the lessons applied.
    supabase
      .from("program_exercise_edits")
      .select(EDIT_SUMMARY_SELECT)
      .eq("coach_id", coachId)
      .in("action", ["removed", "added"])
      .neq("source", "delete_week")
      .gte("created_at", since)
      .order("created_at", { ascending: false })
      .limit(1000),
    supabase
      .from("program_exercise_edits")
      .select(EDIT_SUMMARY_SELECT)
      .eq("coach_id", coachId)
      .gte("created_at", since)
      .order("created_at", { ascending: false })
      .limit(RECENT_EDIT_ROWS),
  ])
  if (lessonRows.error) throw lessonRows.error
  if (recentRows.error) throw recentRows.error
  return summarizeEdits(
    (lessonRows.data ?? []) as unknown as EditRow[],
    (recentRows.data ?? []) as unknown as EditRow[],
  )
}

/**
 * Whether to offer the coach a hard block on this exercise: an AI pick they have now taken out of three or more
 * programs and never put in, and have not blocked already. Same rule as the settings page (lessonsFrom).
 */
export async function getBlockSuggestion(
  coachId: string,
  exerciseId: string,
  now = new Date(),
): Promise<LessonItem | null> {
  const supabase = createServiceRoleClient()
  const since = new Date(now.getTime() - EDIT_LEARNING_DAYS * 86_400_000).toISOString()
  const { data, error } = await supabase
    .from("program_exercise_edits")
    .select("action, ai_pick, exercise_id, program_id, client_id, slot_role, source, exercises(name)")
    .eq("coach_id", coachId)
    .eq("exercise_id", exerciseId)
    .gte("created_at", since)
    .limit(1000)
  if (error) throw error
  const rows = (data ?? []) as unknown as Array<EditRow & { exercises: { name: string } | null }>
  const name = rows.find((r) => r.exercises)?.exercises?.name
  if (!name) return null
  const suggestion = lessonsFrom(
    rows.map((r) => ({
      exercise_id: r.exercise_id,
      action: r.action,
      ai_pick: r.ai_pick,
      program_id: r.program_id ?? null,
      client_id: r.client_id ?? null,
      slot_role: r.slot_role ?? null,
      source: r.source ?? "single",
    })),
    new Map([[exerciseId, { name, category: [], equipment_required: [] }]]),
  ).blockSuggestions[0]
  if (!suggestion) return null
  const { data: block, error: blockError } = await supabase
    .from("exercise_blocks")
    .select("id")
    .eq("coach_id", coachId)
    .eq("exercise_id", exerciseId)
    .is("client_id", null)
    .maybeSingle()
  if (blockError) throw blockError
  // A block is for every slot and every athlete, so the offer carries no slot scope.
  return block ? null : { exercise_id: suggestion.exercise_id, name: suggestion.name, programs: suggestion.programs }
}

/** What the coach's latest generated programs did with the lessons, newest first. */
export async function getLessonUse(coachId: string, limit = 8): Promise<LessonUse[]> {
  const supabase = createServiceRoleClient()
  const { data, error } = await supabase
    .from("ai_generation_log")
    .select("created_at, output_summary")
    .eq("requested_by", coachId)
    .eq("status", "completed")
    .not("program_id", "is", null)
    .order("created_at", { ascending: false })
    // ponytail: the newest 40 program runs. Runs from before 2026-12-01 carry no lessons and are skipped below.
    .limit(40)
  if (error) throw error
  const uses: LessonUse[] = []
  for (const row of (data ?? []) as Array<{ created_at: string; output_summary: unknown }>) {
    const summary = row.output_summary as { program_name?: unknown; lessons?: Record<string, unknown> } | null
    const lessons = summary?.lessons
    if (!lessons || typeof lessons !== "object") continue
    const count = (key: string) => (typeof lessons[key] === "number" ? (lessons[key] as number) : 0)
    uses.push({
      created_at: row.created_at,
      program: typeof summary?.program_name === "string" ? summary.program_name : null,
      avoid_marked: count("avoid_marked"),
      prefer_marked: count("prefer_marked"),
      avoid_used: count("avoid_used"),
      prefer_used: count("prefer_used"),
      tendencies: Array.isArray(lessons.tendencies) ? lessons.tendencies.filter((t) => typeof t === "string") : [],
      equipment_source: typeof lessons.equipment_source === "string" ? lessons.equipment_source : null,
    })
    if (uses.length === limit) break
  }
  return uses
}
