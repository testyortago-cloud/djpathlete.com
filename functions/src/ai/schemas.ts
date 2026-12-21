import { z } from "zod"
import { repairArchitectSlot } from "./slot-normalize.js"

// ─── Shared constants (duplicated from Next.js validators to avoid cross-project deps) ──

const SPLIT_TYPES = [
  "full_body",
  "upper_lower",
  "push_pull_legs",
  "push_pull",
  "body_part",
  "movement_pattern",
  "custom",
] as const

const PERIODIZATION_TYPES = ["linear", "undulating", "block", "reverse_linear", "none"] as const

const MOVEMENT_PATTERNS = [
  "push",
  "pull",
  "squat",
  "hinge",
  "lunge",
  "carry",
  "rotation",
  "isometric",
  "locomotion",
  "conditioning",
] as const

const TECHNIQUES = [
  "straight_set",
  "superset",
  "dropset",
  "giant_set",
  "circuit",
  "rest_pause",
  "amrap",
  "cluster_set",
  "complex",
  "emom",
  "wave_loading",
] as const

const DIFFICULTY_TIERS = ["beginner", "intermediate", "advanced"] as const

// ─── Agent 1: Profile Analysis Schema ────────────────────────────────────────

const volumeTargetSchema = z.object({
  muscle_group: z.string(),
  sets_per_week: z.number(),
  priority: z.enum(["high", "medium", "low"]),
})

const exerciseConstraintSchema = z.object({
  type: z.enum(["avoid_movement", "avoid_equipment", "avoid_muscle", "limit_load", "require_unilateral"]),
  value: z.string(),
  reason: z.string(),
})

const sessionStructureSchema = z.object({
  warm_up_minutes: z.number(),
  main_work_minutes: z.number(),
  cool_down_minutes: z.number(),
  total_exercises: z.number(),
  compound_count: z.number(),
  isolation_count: z.number(),
})

const techniquePlanWeekSchema = z.object({
  week_number: z.number().int().min(1),
  allowed_techniques: z.array(z.enum(TECHNIQUES)).min(1),
  default_technique: z.enum(TECHNIQUES),
  notes: z.string().default(""),
})

const difficultyCeilingWeekSchema = z.object({
  week_number: z.number().int().min(1),
  max_tier: z.enum(DIFFICULTY_TIERS),
  max_score: z.number().min(0).max(10),
})

export const profileAnalysisSchema = z.object({
  recommended_split: z.enum(SPLIT_TYPES),
  recommended_periodization: z.enum(PERIODIZATION_TYPES),
  volume_targets: z.array(volumeTargetSchema).min(1),
  exercise_constraints: z.array(exerciseConstraintSchema),
  session_structure: sessionStructureSchema,
  training_age_category: z.enum(["novice", "intermediate", "advanced", "elite"]),
  technique_plan: z.array(techniquePlanWeekSchema).min(1),
  difficulty_ceiling: z.array(difficultyCeilingWeekSchema).min(1),
  notes: z.string().optional().default(""),
})

// ─── Agent 2: Program Skeleton Schema ────────────────────────────────────────

const exerciseSlotSchema = z.preprocess(repairArchitectSlot, z.object({
  slot_id: z.string(),
  role: z.enum([
    "warm_up",
    "primary_compound",
    "secondary_compound",
    "accessory",
    "isolation",
    "cool_down",
    "power",
    "conditioning",
    "activation",
    "testing",
  ]),
  movement_pattern: z.enum(MOVEMENT_PATTERNS),
  target_muscles: z.array(z.string()).min(1),
  sets: z.number(),
  reps: z.string(),
  rest_seconds: z.number(),
  rpe_target: z.number().nullable(),
  tempo: z.string().nullable(),
  group_tag: z.string().nullable(),
  technique: z.enum(TECHNIQUES).default("straight_set"),
  intensity_pct: z.number().nullable().optional().default(null),
}))

const programDaySchema = z.object({
  day_of_week: z.number(),
  label: z.string(),
  focus: z.string(),
  slots: z.array(exerciseSlotSchema).min(1),
})

const programWeekSchema = z.object({
  week_number: z.number(),
  phase: z.string(),
  intensity_modifier: z.string(),
  days: z.array(programDaySchema).min(1),
})

export const programSkeletonSchema = z.object({
  weeks: z.array(programWeekSchema).min(1),
  split_type: z.enum(SPLIT_TYPES),
  periodization: z.enum(PERIODIZATION_TYPES),
  total_sessions: z.number().optional().default(0),
  notes: z.string().optional().default(""),
})

// ─── Agent 3: Exercise Assignment Schema ─────────────────────────────────────

const assignedExerciseSchema = z.object({
  slot_id: z.string(),
  exercise_id: z.string(),
  exercise_name: z.string(),
  notes: z.string().nullable(),
  // 2026-10-04: unilateral counts go here, not into the note ("6 each side"
  // in a note contradicted reps "6"). buildExerciseRows appends "each side".
  per_side: z.boolean().optional().default(false),
  // The model's own honesty channel. Code re-checks it (slot-fit.ts): a
  // pattern mismatch is "poor" whatever the label says.
  fit: z.enum(["exact", "close", "poor"]).optional().default("close"),
  fit_reason: z.string().nullable().optional().default(null),
})

export const exerciseAssignmentSchema = z.object({
  assignments: z.array(assignedExerciseSchema).min(1),
  substitution_notes: z.array(z.string()),
})

// ─── Agent 4: Validation Result Schema ───────────────────────────────────────

const validationIssueSchema = z.object({
  type: z.enum(["error", "warning"]),
  category: z.string(),
  message: z.string(),
  slot_ref: z.string().optional(),
})

export const validationResultSchema = z.object({
  pass: z.boolean(),
  issues: z.array(validationIssueSchema),
  summary: z.string(),
})

// ─── Cross-layer Validators ──────────────────────────────────────────────────

export type TechniquePlanWeek = z.infer<typeof techniquePlanWeekSchema>
export type DifficultyCeilingWeek = z.infer<typeof difficultyCeilingWeekSchema>

export interface ValidatorResult {
  ok: boolean
  violations: string[]
}

/**
 * Validate the program skeleton (Agent 2 output) against the technique_plan
 * produced by Agent 1. Every slot's technique must be in the allowed_techniques
 * list for that week.
 */
export function validateSkeletonAgainstAnalysis(
  skeleton: z.infer<typeof programSkeletonSchema>,
  analysis: z.infer<typeof profileAnalysisSchema>,
  coachText?: string,
): ValidatorResult {
  const planByWeek = new Map<number, TechniquePlanWeek>()
  for (const wk of analysis.technique_plan) planByWeek.set(wk.week_number, wk)

  const violations: string[] = []
  for (const week of skeleton.weeks) {
    const plan = planByWeek.get(week.week_number)
    if (!plan) {
      violations.push(`week ${week.week_number}: no technique_plan entry from analysis`)
      continue
    }
    const allowed = new Set<string>(plan.allowed_techniques)
    for (const day of week.days) {
      for (const slot of day.slots) {
        if (!allowed.has(slot.technique) && !coachNamesTechnique(slot.technique, coachText)) {
          violations.push(
            `week ${week.week_number} slot ${slot.slot_id}: technique "${slot.technique}" not allowed (allowed: ${plan.allowed_techniques.join(", ")})`,
          )
        }
      }
    }
  }
  return { ok: violations.length === 0, violations }
}

/**
 * A disallowed technique is the ARCHITECT's error, but the retry loop re-runs
 * only the selector, which cannot change a slot's technique — so those retries
 * could never pass (2026-10-04). Repair it once, in code, right after the
 * architect. Mutates in place; returns what changed for the log.
 */
export function repairSkeletonTechniques(
  skeleton: {
    weeks: Array<{
      week_number: number
      days: Array<{ slots: Array<{ slot_id: string; technique: string; group_tag?: string | null }> }>
    }>
  },
  // Structural, not TechniquePlanWeek[]: the orchestrator's ProfileAnalysis type carries plain strings.
  plan: Array<{ week_number: number; allowed_techniques: readonly string[]; default_technique: string }>,
  coachText?: string,
): Array<{ slot_id: string; from: string; to: string }> {
  const byWeek = new Map(plan.map((p) => [p.week_number, p]))
  const changes: Array<{ slot_id: string; from: string; to: string }> = []
  for (const week of skeleton.weeks) {
    const p = byWeek.get(week.week_number)
    if (!p) continue
    const allowed = new Set<string>(p.allowed_techniques)
    const to = allowed.has(p.default_technique) ? p.default_technique : (p.allowed_techniques[0] ?? p.default_technique)
    for (const day of week.days)
      for (const slot of day.slots) {
        if (allowed.has(slot.technique) || coachNamesTechnique(slot.technique, coachText)) continue
        changes.push({ slot_id: slot.slot_id, from: slot.technique, to })
        slot.technique = to
        if (to === "straight_set") slot.group_tag = null
      }
  }
  return changes
}

/**
 * Coach-named techniques outrank technique_plan (architect rule 13), so the
 * repair and the validator both leave them alone. Over-matches "no supersets"
 * on purpose: the cost is only that the coach's own words win.
 */
const TECHNIQUE_WORDS: Record<string, RegExp> = {
  cluster_set: /cluster/i,
  rest_pause: /rest[- ]?pause/i,
  dropset: /drop[- ]?set/i,
  emom: /\bemom\b|every minute on the minute/i,
  wave_loading: /wave/i,
  complex: /\bcomplex(es)?\b/i,
  circuit: /circuit/i,
  giant_set: /giant/i,
  superset: /superset|tri[- ]?set/i,
  amrap: /\bamrap\b/i,
}

export function coachNamesTechnique(technique: string, coachText: string | undefined | null): boolean {
  return !!coachText && !!TECHNIQUE_WORDS[technique]?.test(coachText)
}

/**
 * Validate exercise assignments (Agent 3 output) against the difficulty_ceiling
 * produced by Agent 1. For each week, the assigned exercise must not exceed the
 * ceiling's max_tier; if its tier equals max_tier, its difficulty_score must
 * not exceed max_score.
 */
export function validateAssignmentAgainstCeiling(
  assignment: z.input<typeof exerciseAssignmentSchema>,
  difficultyCeiling: DifficultyCeilingWeek[],
  slotInWeek: Map<string, number>,
  exerciseLibrary: Array<{ id: string; difficulty: string; difficulty_score: number | null | undefined }>,
  unlockedIds?: Set<string>,
): ValidatorResult {
  const ceilingByWeek = new Map<number, DifficultyCeilingWeek>()
  for (const c of difficultyCeiling) ceilingByWeek.set(c.week_number, c)

  const exById = new Map(exerciseLibrary.map((e) => [e.id, e]))
  const tierIdx = (tier: string) => DIFFICULTY_TIERS.indexOf(tier as (typeof DIFFICULTY_TIERS)[number])

  const violations: string[] = []
  for (const a of assignment.assignments) {
    // The coach explicitly named this exercise. Agent 1 derives
    // difficulty_ceiling from the client profile, so without this exemption the
    // ceiling rejects the very exercise the input filters were told to admit —
    // three identical retries, then a failed generation.
    if (unlockedIds?.has(a.exercise_id)) continue
    const weekNum = slotInWeek.get(a.slot_id)
    if (weekNum === undefined) continue
    const ceiling = ceilingByWeek.get(weekNum)
    if (!ceiling) {
      violations.push(`week ${weekNum} slot ${a.slot_id}: no difficulty_ceiling entry`)
      continue
    }
    const ex = exById.get(a.exercise_id)
    if (!ex) continue

    const exIdx = tierIdx(ex.difficulty)
    const maxIdx = tierIdx(ceiling.max_tier)
    if (exIdx === -1 || maxIdx === -1) continue

    if (exIdx > maxIdx) {
      violations.push(
        `week ${weekNum} slot ${a.slot_id}: exercise "${ex.id}" tier "${ex.difficulty}" exceeds ceiling "${ceiling.max_tier}"`,
      )
      continue
    }
    if (exIdx === maxIdx && ex.difficulty_score != null && ex.difficulty_score > ceiling.max_score) {
      violations.push(
        `week ${weekNum} slot ${a.slot_id}: exercise "${ex.id}" score ${ex.difficulty_score} exceeds max_score ${ceiling.max_score}`,
      )
    }
  }
  return { ok: violations.length === 0, violations }
}

// ─── Program Import (Excel → AI program) ─────────────────────────────────────

const PROGRAM_DIFFICULTIES = ["beginner", "intermediate", "advanced", "elite"] as const
const PROGRAM_TIERS = ["generalize", "premium"] as const

export const parsedSheetSchema = z.object({
  sheets: z.array(z.object({ name: z.string(), rows: z.array(z.array(z.string())) })).min(1),
})

const importExerciseSchema = z.object({
  raw_name: z.string().min(1),
  order_index: z.number().int().min(0),
  sets: z.number().int().min(1).max(20).nullish(),
  reps: z.string().max(40).nullish(),
  rest_seconds: z.number().int().min(0).max(1200).nullish(),
  rpe_target: z.number().min(1).max(10).nullish(),
  tempo: z.string().max(20).nullish(),
  technique: z.enum(TECHNIQUES).nullish(),
  group_tag: z.string().max(40).nullish(),
  notes: z.string().max(1000).nullish(),
})

const importDaySchema = z.object({
  week_number: z.number().int().min(1).max(52),
  day_of_week: z.number().int().min(1).max(7),
  day_label: z.string().max(60).nullish(),
  exercises: z.array(importExerciseSchema),
})

export const programImportSchema = z.object({
  program: z.object({
    name: z.string().min(1).max(200),
    description: z.string().max(2000).nullish(),
    duration_weeks: z.number().int().min(1).max(52),
    sessions_per_week: z.number().int().min(1).max(7),
    split_type: z.enum(SPLIT_TYPES).nullish(),
    periodization: z.enum(PERIODIZATION_TYPES).nullish(),
    difficulty: z.enum(PROGRAM_DIFFICULTIES).default("intermediate"),
    category: z.array(z.string()).min(1).default(["strength"]),
    tier: z.enum(PROGRAM_TIERS).default("premium"),
  }),
  days: z.array(importDaySchema).min(1),
  interpretation_notes: z.string().max(4000).nullish(),
  gaps_filled: z.array(z.string()).default([]),
  assumptions: z.array(z.string()).default([]),
})

export type ProgramImportPlan = z.infer<typeof programImportSchema>

// ─── Voice drift assessment (Phase 5e) ──
// Used by voice-drift-monitor.ts to structure Claude's audit output.

export const voiceDriftIssueSchema = z.object({
  issue: z.string().min(1).describe("Concrete deviation from the voice profile"),
  suggestion: z.string().min(1).describe("One-sentence actionable fix"),
})

export const voiceDriftAssessmentSchema = z.object({
  drift_score: z.number().int().min(0).max(100).describe("0 = perfectly on-brand, 100 = completely off-brand"),
  severity: z
    .enum(["low", "medium", "high"])
    .describe("low (<40), medium (40-69), high (>=70). Use editorial judgment on the boundary"),
  issues: z.array(voiceDriftIssueSchema).max(4).describe("Empty when on-brand, otherwise 1-4 items"),
})

export type VoiceDriftAssessment = z.infer<typeof voiceDriftAssessmentSchema>
