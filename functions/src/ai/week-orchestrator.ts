import type {
  AssignedExercise,
  CompressedExercise,
  ExerciseSlot,
  ProgramWeek,
  ExerciseAssignment,
  ValidationResult,
} from "./types.js"
import { callAgent, MODEL_PROGRAM_ARCHITECT, MODEL_EXERCISE_SELECTOR, PROGRAM_AGENT_EFFORT } from "./anthropic.js"
import { isAbortError, type Deadline } from "../lib/deadline.js"
import { scoreAndFilterExercises, semanticFilterExercises, filterByInjuredJoints } from "./exercise-filter.js"
import { programSkeletonSchema, exerciseAssignmentSchema } from "./schemas.js"
import { EXERCISE_SELECTOR_PROMPT, PRIORITY_LADDER } from "./prompts.js"
import { buildProfileContext, buildAthleteContext, resolveClientDifficulty } from "./athlete-context.js"
import { muscleVocabulary, normalizeSkeletonInPlace, stripUnrequestedIntensity } from "./slot-normalize.js"
import { gradeFits, type SlotFitItem } from "./slot-fit.js"
import { filterByDifficultyLevel, filterByProgressionPhase } from "./exercise-context.js"
import {
  asksForPrepWork,
  buildMissFeedback,
  countNonPrepSlots,
  difficultyCeilingFor,
  findWorkingSlotMisses,
  floorTierFor,
  formatLibraryWithPrepOnly,
  prepOnlyIds,
  shouldRetryForMisses,
  type WorkingSlotRules,
} from "./working-slots.js"
import { extractInstructionIntent, resolveIntentToExerciseIds } from "./instruction-intent.js"
import { getExercisesForAI } from "./program-chat-tools.js"
import {
  buildPriorContextFromExistingExercises,
  dedupAssignmentsInPlace,
  countWorkingSlots,
  verifyWeekAgainstExisting,
  verifyWithinWeekDuplicates,
} from "./dedup-verify.js"
import { getCoachPolicyFromFn, formatCoachPolicyAsInstructions } from "./coach-policy.js"
import {
  getCoachRecentUsageFromFn,
  getClientRecentUsageFromFn,
  recordUsageFromFn,
  getClientFavoriteExerciseIds,
} from "./usage-history.js"
import { getSupabase } from "../lib/supabase.js"
import { getSetting } from "../lib/system-settings.js"
import {
  coachMarksFor,
  markedPicks,
  formatLessonsNote,
  getCoachEditRowsFromFn,
  learningFrom,
} from "./edit-learning.js"
import type { LessonEdit } from "./edit-lessons.js"
import { getBlockedExerciseIdsFromFn } from "../lib/exercise-blocks.js"
import {
  getProgramById,
  getClientProfile,
  getClientName,
  bulkAddExercisesToProgram,
  extractInjuredJoints,
  buildCoachInstructionsSection,
  buildPoolNote,
  buildNamedNote,
  specificNamedIds,
  applyPoolFilter,
  createJobProgressUpdater,
  createCancellationChecker,
  buildSlotLookups,
  buildExerciseRows,
  cleanTempo,
  dedupeSkeletonDaysInPlace,
  resolveCrossDayExcludeIds,
  planExclusions,
  filterCandidateEquipment,
  findUncoveredPatterns,
  remapUncoveredSlotPatterns,
  buildPoolPatternSection,
  findEquipmentViolations,
  buildEquipmentWarnings,
  resolveEffectiveEquipment,
  libraryEquipmentOf,
  withPreferredPool,
  buildPreferredPoolWarnings,
  buildPreferredPoolPlanSection,
  withoutPoolHistory,
} from "./shared-helpers.js"
import type { ProfileAnalysis } from "./types.js"
import {
  findIsometricRepsIssues,
  findRepeatedMovementFamilies,
  buildIsometricWarning,
  buildMovementFamilyWarning,
  buildHallucinatedIdWarning,
} from "./program-quality.js"
import { enrichCoachInstructions, buildAgentInstructions, type InstructionsUsed } from "./instruction-enrich.js"
import { statesExerciseCount } from "./instruction-count.js"
import {
  buildInstructionCheckWarning,
  coachNamedMatches,
  coachLibraryGaps,
  type CheckDayRow,
  type CheckInput,
  type InstructionCheck,
} from "./instruction-check.js"
import { runWithComplianceCheck, checkWithinBudget, SAVE_RESERVE_MS } from "./compliance-loop.js"
import {
  findUnassignedSlots,
  buildUnassignedSlotsFeedback,
  buildUnfilledSlotsWarning,
  pickMoreComplete,
} from "./selector-coverage.js"
import {
  DEFAULT_DAY_CONCURRENCY,
  SELECTOR_CHUNK_THRESHOLD,
  buildAlreadySelectedSection,
  dayLabel,
  dayScopedSkeleton,
  mergeAssignments,
  planDayBatches,
  shouldChunkSelector,
  type PickedExercise,
} from "./selector-chunking.js"
import { placeStaples, stapleNote, staplesDueInWeek, staplesFromParams } from "./staples.js"
import { z } from "zod"

const MAX_RETRIES = 2

// How far (in weeks, either direction) the dedup AVOID-list looks from the
// target week. Bounds the prompt size regardless of program length — full-
// history dedup scaled linearly with week number, so a Week 11+ generation
// carried 10 weeks of "AVOID: ..." entries into the selector prompt. That's
// both a bigger prompt AND a harder constraint to satisfy, so late-program
// generations burned through all MAX_RETRIES selector attempts and blew the
// 450s WEEK_GENERATION_BUDGET_MS ceiling (functions/src/week-generation.ts).
// A window still catches the repetition a coach would actually notice
// (recent weeks) without unbounded growth over a program's lifetime.
const DEDUP_CONTEXT_WINDOW_WEEKS = 6

// ─── Module-scope constants ──────────────────────────────────────────────────

const VARIETY_ROLES = new Set<string>([
  "primary_compound",
  "secondary_compound",
  "accessory",
  "isolation",
  "power",
  "conditioning",
  "activation",
  "testing",
])

// ─── Types ──────────────────────────────────────────────────────────────────

export interface WeekGenerationRequest {
  program_id: string
  assignment_id?: string
  client_id?: string
  admin_instructions?: string
  /** When set, generate into this specific (blank) week instead of appending a new one */
  target_week_number?: number
  /** When set, generate exercises for this single day only (1=Monday … 7=Sunday) */
  target_day_of_week?: number
  /** When set, the AI biases selection toward this coach-curated pool (see pool_mode for hard vs soft) */
  pool_exercise_ids?: string[]
  /**
   * How the Exercise Pool is treated:
   * - "preferred" (default) → strong bias + prompt guidance, but AI may pull
   *   from the full library when no pool exercise fits a slot
   * - "strict" → hard restriction: AI may ONLY pick from the pool
   */
  pool_mode?: "preferred" | "strict"
  /** When set, ignore the client profile and rely on coach instructions */
  ignore_profile?: boolean
  /**
   * Equipment available for THIS generation only — the coach's answer to "what
   * can they actually reach this week", which a travelling client's stored
   * profile cannot express. Replaces `profile.available_equipment` rather than
   * widening it, and an empty array is a real answer ("nothing at all"), not
   * "unset". Never written back to the profile: travel is temporary.
   *
   * `null` is how "no override" arrives from Firestore, which rejects
   * `undefined` as a field value — hence the Array.isArray() test rather than
   * a `!== undefined` one.
   */
  equipment_override?: string[] | null
}

export interface WeekGenerationResult {
  new_week_number: number
  exercises_added: number
  token_usage: {
    architect: number
    selector: number
    total: number
    cache_creation: number
    cache_read: number
  }
  duration_ms: number
  /**
   * Coach-facing notices about how this generation was constrained — pool
   * attrition, slots that had to repeat an exercise, notes stripped for leaking
   * pipeline internals. Empty on a clean run. Rendered by the generate dialogs;
   * these were console-only before, which is why a duplicate-laden week looked
   * identical to a good one.
   */
  warnings: string[]
  /**
   * How the coach's instructions were read: their words, and the Opus rewrite
   * the agents were given (or why there was none). null when the coach wrote
   * nothing. Shown as "How the AI read your instructions".
   */
  instructions_used: InstructionsUsed | null
  /**
   * The finished day/week checked against the coach's instructions (and the
   * Exercise Pool), and whether it was rebuilt once to fix a miss. null when
   * there was nothing to check: no instructions and no pool. Shown as "Your
   * instructions, checked".
   */
  instruction_check: InstructionCheck | null
  /** Picks that do not really match their slot (slot-fit.ts). Shown, never rebuilt. */
  slot_fit?: SlotFitItem[]
}

// ─── Local Supabase helpers (not shared — specific to week orchestrator) ────

async function getProgramExercises(programId: string) {
  const supabase = getSupabase()
  const { data, error } = await supabase
    .from("program_exercises")
    .select("*, exercises(name, movement_pattern, primary_muscles, equipment_required)")
    .eq("program_id", programId)
    .order("week_number", { ascending: true })
    .order("day_of_week", { ascending: true })
    .order("order_index", { ascending: true })
  if (error) throw new Error(`Failed to fetch program exercises: ${error.message}`)
  return data ?? []
}

async function getRecentProgress(userId: string, exerciseIds: string[], limit = 50) {
  if (exerciseIds.length === 0) return []
  const supabase = getSupabase()
  const { data, error } = await supabase
    .from("exercise_progress")
    .select("*, exercises(name)")
    .eq("user_id", userId)
    .in("exercise_id", exerciseIds)
    .order("completed_at", { ascending: false })
    .limit(limit)
  if (error) return []
  return data ?? []
}

async function updateProgramDuration(programId: string, newDuration: number) {
  const supabase = getSupabase()
  const { error } = await supabase.from("programs").update({ duration_weeks: newDuration }).eq("id", programId)
  if (error) throw new Error(`Failed to update program duration: ${error.message}`)
}

async function updateAssignmentTotalWeeks(assignmentId: string, newTotal: number) {
  const supabase = getSupabase()
  const { error } = await supabase.from("program_assignments").update({ total_weeks: newTotal }).eq("id", assignmentId)
  if (error) console.warn(`[week-orchestrator] Failed to update assignment total_weeks: ${error.message}`)
}

// ─── Architect Prompt (unified for week + day modes) ───────────────────────

const DAY_NAMES = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]

const SLOT_SCHEMA = `{
              "slot_id": string (unique, format "w{week}d{day}s{slot}"),
              "role": "warm_up" | "primary_compound" | "secondary_compound" | "accessory" | "isolation" | "cool_down" | "power" | "conditioning" | "activation" | "testing",
              "movement_pattern": "push" | "pull" | "squat" | "hinge" | "lunge" | "carry" | "rotation" | "isometric" | "locomotion" | "conditioning",
              "target_muscles": [string],
              "sets": number,
              "reps": string. A HOLD IS ALWAYS A TIME, NEVER A COUNT: when movement_pattern is "isometric", or the exercise is a plank / hold / iso variant, write a duration ("30s", "40 sec", "30s each side") and never a rep count ("10", "8-10", "6 each side") — a plank has no reps. Everything else is a count: "8-10", "10 cal", "3+3+3", "3/2/1/3/2/1".
              "rest_seconds": number,
              "rpe_target": number | null,
              "tempo": string | null. Counted phases only, digits and X: "3-1-2-0", "2-0-X-0", "4-2-4". Never words such as "controlled", "explosive" or "30s hold": a hold time goes in reps. null when there is no counted tempo.
              "group_tag": string | null,
              "technique": "straight_set" | "superset" | "dropset" | "giant_set" | "circuit" | "rest_pause" | "amrap" | "cluster_set" | "complex" | "emom" | "wave_loading",
              "intensity_pct": number | null (percentage of 1RM — ONLY when the coach's words give a percentage; otherwise null)
            }`

/**
 * The closing directive on the architect's user turn.
 *
 * Day mode used to end with "Look at what {day} typically contains in prior
 * weeks to determine the appropriate focus, exercise count, and session
 * structure" UNCONDITIONALLY. Together with day rule 2 that told the model
 * twice to take the exercise count from history, and it beat the coach's own
 * count: a Full Body Day asking for 3 squat / 3 hinge / 3 push / 3 pull /
 * 3 core came back with 7 exercises, which is what prior Fridays held. The
 * count clause is now dropped whenever the coach STATED a count (see
 * statesExerciseCount), and replaced with the opposite instruction. Exported
 * for the prompt test.
 */
export function buildDesignDirective(args: {
  isSingleDay: boolean
  targetDayName: string | null
  newWeekNumber: number
  targetDayOfWeek: number | null
  splitType: string
  periodization: string
  /** The coach's own words state how many exercises to build — statesExerciseCount. */
  coachStatesCount: boolean
  /** describeDaySize's sentence; read only when the coach stated no count. */
  daySize?: string | null
}): string {
  const { isSingleDay, targetDayName, newWeekNumber, targetDayOfWeek, splitType, periodization } = args

  if (!isSingleDay) {
    return `Design Week ${newWeekNumber} for this program. The week MUST have week_number=${newWeekNumber}. Match the existing program's split (${splitType}), periodization (${periodization}), and training days.`
  }

  // When the coach STATED a count, prior weeks inform focus and structure —
  // never the count. Otherwise history is the only signal there is. Before
  // 2026-10-01 this keyed on "any instructions at all", so "2-4 sets" with no
  // count told the model the coach had set one, and it built a 2-slot day.
  const derivedFromHistory = args.coachStatesCount
    ? "focus and session structure"
    : "focus, exercise count, and session structure"

  const countClause = args.coachStatesCount
    ? ` The Coach Instructions above set the exercise count for this day: follow them exactly, even where the resulting total is far larger or smaller than prior ${targetDayName}s. Do NOT fall back to the prior-week count.`
    : ` Any Coach Instructions above do not state an exercise count, so take the count from the program — never derive it from set, rep, rest or tempo numbers.${args.daySize ? ` ${args.daySize}` : ""}`

  return `Design ${targetDayName} for Week ${newWeekNumber}. The output MUST have week_number=${newWeekNumber} and exactly ONE day with day_of_week=${targetDayOfWeek}. Match the existing program's split (${splitType}) and periodization (${periodization}). Look at what ${targetDayName} typically contains in other weeks to determine the appropriate ${derivedFromHistory}.${countClause}`
}

/**
 * How big this weekday usually is in this program, as a sentence for the
 * architect — or null when the program has nothing to go on.
 *
 * Reads EVERY other week, not just earlier ones: the detailed history the
 * architect sees covers only the weeks BEFORE the target, so filling Week 1 of
 * a program whose weeks 2-8 are built gave it nothing (Chris H, 2026-10-01).
 * When this weekday has never been built, the program's typical day stands in.
 */
export function describeDaySize(
  rows: Array<{ week_number: number; day_of_week: number }>,
  target: { targetWeek: number; targetDayOfWeek: number; targetDayName: string },
): string | null {
  const counts = new Map<string, { week: number; day: number; n: number }>()
  for (const r of rows) {
    if (r.week_number === target.targetWeek && r.day_of_week === target.targetDayOfWeek) continue
    const key = `${r.week_number}:${r.day_of_week}`
    const c = counts.get(key) ?? { week: r.week_number, day: r.day_of_week, n: 0 }
    c.n++
    counts.set(key, c)
  }
  if (counts.size === 0) return null

  const median = (xs: number[]) => {
    const s = [...xs].sort((a, b) => a - b)
    return s[Math.floor((s.length - 1) / 2)]
  }

  const sameDay = [...counts.values()]
    .filter((c) => c.day === target.targetDayOfWeek)
    .sort((a, b) => a.week - b.week)
  if (sameDay.length > 0) {
    return (
      `${target.targetDayName} in other weeks of this program: ` +
      `${sameDay.map((c) => `Week ${c.week}: ${c.n}`).join(", ")} exercises. ` +
      `Unless the coach states a count, build ${median(sameDay.map((c) => c.n))} slots.`
    )
  }
  return (
    `${target.targetDayName} has not been built in any other week; this program's training days hold ` +
    `${median([...counts.values()].map((c) => c.n))} exercises at the median. ` +
    `Unless the coach states a count, build ${median([...counts.values()].map((c) => c.n))} slots.`
  )
}

export function buildArchitectPrompt(mode: "week" | "day"): string {
  const isDay = mode === "day"
  const entity = isDay ? "a SINGLE TRAINING DAY within a week of" : "the NEXT WEEK of"
  const entityShort = isDay ? "ONE day" : "ONE week"
  const daysConstraint = isDay ? "exactly ONE day in the" : ""

  const goals = isDay
    ? `1. Follows the program's established split, periodization, and structure
2. Progresses appropriately based on the client's actual performance data
3. Rotates every working exercise from prior weeks while keeping each slot's movement pattern and purpose
4. Respects the admin coach's specific instructions (if provided)
5. Fits logically within the existing week — consider what other days already have`
    : `1. Follows the program's established split, periodization, and structure
2. Progresses appropriately based on the client's actual performance data
3. Rotates every working exercise from prior weeks while keeping each slot's movement pattern and purpose
4. Respects the admin coach's specific instructions (if provided)
5. Builds on the program's progression arc — review the full week-by-week summary to understand themes, muscle emphasis shifts, and training phases across the entire program history`

  const totalSessions = isDay ? `"total_sessions": 1,` : `"total_sessions": number (number of days in THIS week only),`
  const notesDesc = isDay ? "rationale for this day's design" : "rationale for this week's design"
  const dayOfWeekDesc = isDay ? "(the specific day requested)" : "(1=Monday, 7=Sunday)"
  const weekNumberDesc = isDay ? "number" : "number (the next week number)"

  const rules = isDay
    ? `Rules:
1. Output EXACTLY ONE day in the "days" array — the specific day_of_week requested.
2. MATCH the program's existing structure for this day: look at what this day_of_week typically contains in prior weeks (muscle groups, exercise count, session focus). The prior-week exercise count is only a DEFAULT — rule 6 overrides it whenever the coach states counts of their own.
3. COMPLEMENT other days already programmed in this week: do not load a movement pattern heavily (primary/secondary compound at RPE 8+) within 48 hours of another day that already does. On full_body and DUP programs, training the same patterns on several days is expected.
4. PROGRESS appropriately based on the client's logged performance. Primary compounds: RPE 6-7 in week 1, 7-8 in week 2, 8-9 from week 3 until a deload.
5. ROTATE ALL WORKING EXERCISES — use DIFFERENT exercises than prior weeks for the same slot roles.
6. COACH INSTRUCTIONS (ladder rank 3) override every default in this prompt, including technique selection, exercise structure, and progression logic — never injury exclusions, the coach's equipment setting or blocked exercises:
   - If the coach names a technique (e.g., "no supersets", "use straight sets only", "use cluster sets", "rest-pause on compounds"), apply EXACTLY that technique regardless of the client's level or time constraints — never substitute supersets because they are more familiar.
   - If the coach specifies exercise counts (e.g., "4 power exercises", "2 quad exercises"), create EXACTLY that many slots with matching roles/patterns/muscles. A per-pattern list ("3 squat pattern, 3 hinge, 3 upper push, 3 upper pull, 3 core") is a count PER LINE — sum the lines and build that many slots. This OVERRIDES the prior-week exercise count in rule 2 and any session time budget, even when the total is far larger or smaller than prior weeks. A leading number is a count of EXERCISES, never of sets, unless the coach writes "sets".
   - If the coach says "make this a deload day", set intensity_modifier to "low/deload" and reduce slot count.
   - If the coach specifies session structure (e.g., "start with plyometrics"), arrange slots accordingly.
7. Use the slot_id format: "w{week_number}d{day_of_week}s{slot_index}".
8. NULL METRIC HANDLING: When the recent performance logs show completed exercises with null rpe or null weight_kg, do NOT use them as a progression signal. Repeat the prior week's load/intensity prescription verbatim for those exercises. Only auto-progress where rpe was actually logged.
9. Use only values from the "Muscle names" list in the user message for target_muscles.
10. Output ONLY the JSON object, no additional text.`
    : `Rules:
1. MATCH the existing program structure: same split type, same number of training days per week, same day_of_week values.
2. PROGRESS appropriately based on the client's logged performance:
   - Primary compounds: RPE 6-7 in week 1, 7-8 in week 2, 8-9 from week 3 until a deload.
   - If the client hit their targets comfortably (RPE < prescribed), increase load or volume slightly.
   - If the client struggled (RPE higher than prescribed, missed reps), maintain or slightly reduce.
   - If it's time for a deload (typically every 3-4 weeks of hard training), reduce volume by 40-50%.
3. ROTATE ALL WORKING EXERCISES every week — compounds, accessories, and isolations MUST all use DIFFERENT exercises than prior weeks. For compound slots, pick a different exercise that trains the SAME movement pattern and muscles (e.g., Week 1 Back Squat → Week 2 Front Squat). Code rejects any working exercise_id from the AVOID list.
4. ACCESSORY and ISOLATION slots — additionally vary the movement patterns or target muscles every 2-3 weeks for even more variety.
5. COACH INSTRUCTIONS (ladder rank 3) override every default in this prompt, including technique selection, exercise structure, and progression logic — never injury exclusions, the coach's equipment setting or blocked exercises. The coach may specify:
   - A THEME or FOCUS AREA (e.g., "lower leg focus", "glute emphasis", "no equipment this week")
   - A SHIFT in emphasis while maintaining a theme (e.g., "keep lower leg theme but add glutes")
   - Equipment constraints for this specific week (e.g., "bodyweight only", "bands only")
   - TECHNIQUE PREFERENCES (e.g., "no supersets", "use straight sets only", "use cluster sets", "use tri-sets", "rest-pause on compounds", "wave loading", "avoid circuits"). If the coach specifies technique preferences, follow them EXACTLY — even if they conflict with what would normally be recommended for this client's level or time constraints. When the coach NAMES a technique, apply that exact technique on the relevant slots — do NOT substitute supersets or straight sets because they are more familiar. If the coach asks for cluster sets, the slots use cluster_set. If the coach says "avoid supersets", ALL techniques must be straight_set, dropset, rest_pause, cluster_set, or other non-superset methods.
   When a theme is specified, bias slot target_muscles and movement_patterns toward that theme while still maintaining a balanced program.
   - EXERCISE COUNTS (e.g., "4 power exercises", "2 quad exercises and 1 hamstring"): create EXACTLY that many slots with matching roles/patterns/muscles. This overrides the default time-budget caps.
   - DELOAD PLACEMENT (e.g., "make this a deload week"): set intensity_modifier to "low/deload", reduce slot count by 30-40%, keep compound movements and drop most accessories.
   - SESSION STRUCTURE (e.g., "start with plyometrics", "end with core"): arrange slots in the specified order.
6. Session time budget: keep the same number of exercises per day as previous weeks unless the coach says otherwise.
7. Use the same slot_id format: "w{week_number}d{day_of_week}s{slot_index}".
8. Review the FULL PROGRAM PROGRESSION summary — understand the arc of the entire program (what muscles were emphasized each week, how themes evolved) before designing this week.
9. NULL METRIC HANDLING: When the recent performance logs show completed exercises with null rpe or null weight_kg, do NOT use them as a progression signal. Repeat the prior week's load/intensity prescription verbatim for those exercises. Only auto-progress where rpe was actually logged. Do NOT add new accessory volume justified by "the client tolerated last week well" if last week has no rpe.
10. Use only values from the "Muscle names" list in the user message for target_muscles.
11. Output ONLY the JSON object, no additional text.`

  return `You are a performance system architect designing ${entity} an ongoing training program. You have access to the full program history (week-by-week progression summary + detailed recent weeks) and the client's actual training logs.

Your job is to design ${entityShort} that:
${goals}

${PRIORITY_LADDER}

Given the program context, client progress data, and coach instructions, output a JSON object with this structure — it MUST contain exactly ONE week${daysConstraint ? ` with ${daysConstraint}` : " in the"} "days" array:

{
  "weeks": [
    {
      "week_number": ${weekNumberDesc},
      "phase": string (e.g., "Hypertrophy", "Strength", "Deload"),
      "intensity_modifier": string (e.g., "moderate", "high", "low/deload"),
      "days": [
        {
          "day_of_week": number ${dayOfWeekDesc},
          "label": string,
          "focus": string,
          "slots": [
            ${SLOT_SCHEMA}
          ]
        }
      ]
    }
  ],
  "split_type": string (must match the program's existing split),
  "periodization": string (must match the program's existing periodization),
  ${totalSessions}
  "notes": string (${notesDesc})
}

${rules}`
}

// ─── Single-week skeleton schema (reuses programSkeletonSchema) ─────────────

const weekSkeletonSchema = programSkeletonSchema

// ─── Log Quality Helper ──────────────────────────────────────────────────────

/**
 * Compute the fraction of recent logs that have rpe recorded.
 * Used to decide whether the AI should autoregulate or fall back to fixed progression.
 * Returns 1.0 when there are no logs (no signal to lose).
 */
export function computeRpeLogQuality(logs: Array<{ rpe?: number | null; weight_kg?: number | null }>): {
  quality: number
  sample_size: number
} {
  if (logs.length === 0) return { quality: 1.0, sample_size: 0 }
  const withRpe = logs.filter((l) => l.rpe != null && l.rpe >= 1 && l.rpe <= 10).length
  return { quality: withRpe / logs.length, sample_size: logs.length }
}

// ─── Week Focus Summary Builder ─────────────────────────────────────────────

/**
 * Builds a compact summary of each week's focus: primary muscles hit,
 * movement patterns used, and exercise count. This gives the AI full
 * progression context without sending every exercise detail for every week.
 */
export function buildWeekFocusSummary(exercises: Record<string, unknown>[]): {
  week: number
  days: number
  exercises: number
  /** Load, so a past deload is visible to the architect (2026-10-04). */
  total_sets: number
  avg_rpe: number | null
  primary_muscles: string[]
  movement_patterns: string[]
  exercise_names: string[]
}[] {
  const weekMap = new Map<
    number,
    {
      days: Set<number>
      muscles: Map<string, number>
      patterns: Map<string, number>
      names: string[]
      sets: number
      rpes: number[]
    }
  >()

  for (const pe of exercises) {
    const week = pe.week_number as number
    if (!weekMap.has(week)) {
      weekMap.set(week, { days: new Set(), muscles: new Map(), patterns: new Map(), names: [], sets: 0, rpes: [] })
    }
    const w = weekMap.get(week)!
    w.days.add(pe.day_of_week as number)
    if (typeof pe.sets === "number") w.sets += pe.sets
    if (typeof pe.rpe_target === "number") w.rpes.push(pe.rpe_target)

    const ex = pe.exercises as { name?: string; movement_pattern?: string; primary_muscles?: string[] } | undefined
    if (ex?.name) w.names.push(ex.name)
    if (ex?.movement_pattern) {
      w.patterns.set(ex.movement_pattern, (w.patterns.get(ex.movement_pattern) ?? 0) + 1)
    }
    if (ex?.primary_muscles) {
      for (const m of ex.primary_muscles) {
        w.muscles.set(m, (w.muscles.get(m) ?? 0) + 1)
      }
    }
  }

  return Array.from(weekMap.entries())
    .sort(([a], [b]) => a - b)
    .map(([week, data]) => ({
      week,
      days: data.days.size,
      exercises: data.names.length,
      total_sets: data.sets,
      avg_rpe: data.rpes.length
        ? Math.round((data.rpes.reduce((s, r) => s + r, 0) / data.rpes.length) * 10) / 10
        : null,
      primary_muscles: Array.from(data.muscles.entries())
        .sort((a, b) => b[1] - a[1])
        .slice(0, 6)
        .map(([m]) => m),
      movement_patterns: Array.from(data.patterns.entries())
        .sort((a, b) => b[1] - a[1])
        .map(([p]) => p),
      exercise_names: data.names,
    }))
}

/**
 * Windows existingExercises to `windowWeeks` of `targetWeekNumber` (both
 * directions — so filling an earlier blank week still sees later weeks that
 * already exist) and maps each row into the shape
 * `buildPriorContextFromExistingExercises` expects. Exported for direct unit
 * testing of the window boundary; see DEDUP_CONTEXT_WINDOW_WEEKS for why the
 * dedup context is windowed rather than pulling full program history.
 */
export function buildDedupSourceExercises(
  existingExercises: Record<string, unknown>[],
  targetWeekNumber: number,
  windowWeeks: number = DEDUP_CONTEXT_WINDOW_WEEKS,
): { exercise_id: string; exercise_name: string; week_number: number; role: string; slot_group: string }[] {
  return existingExercises
    .filter((pe) => Math.abs((pe.week_number as number) - targetWeekNumber) <= windowWeeks)
    .map((pe) => {
      const ex = pe.exercises as { name?: string; movement_pattern?: string; primary_muscles?: string[] } | undefined
      const orderIdx = pe.order_index as number
      // Prefer DB-stored slot_role; fall back to inference for legacy rows.
      let inferredRole = (pe.slot_role as string | null) ?? null
      if (!inferredRole) {
        if (orderIdx === 0) inferredRole = "warm_up"
        else if (orderIdx <= 2) inferredRole = "primary_compound"
        else inferredRole = "accessory"
      }
      const slotGroup = `${inferredRole}|${ex?.movement_pattern ?? "unknown"}|${(ex?.primary_muscles ?? []).sort().join(",")}`
      return {
        exercise_id: pe.exercise_id as string,
        exercise_name: ex?.name ?? "Unknown",
        week_number: pe.week_number as number,
        role: inferredRole,
        slot_group: slotGroup,
      }
    })
}

/**
 * Why a week (or one day of it) cannot be generated into, or null when it is
 * empty. Run at the start AND again at the save: with the instruction check and
 * rebuild a run takes minutes, and on 2026-10-02 the owner started a second
 * "Fill Week 8" while the first was still going — both had passed the start
 * check, so both would have written into Week 8.
 */
export function targetConflict(
  rows: Array<{ week_number: number; day_of_week: number }>,
  weekNumber: number,
  dayOfWeek: number | null,
  opts: { atSave?: boolean } = {},
): string | null {
  const taken = rows.filter(
    (r) => r.week_number === weekNumber && (dayOfWeek == null || r.day_of_week === dayOfWeek),
  ).length
  if (taken === 0) return null
  const target = dayOfWeek == null ? `Week ${weekNumber}` : `${DAY_NAMES[dayOfWeek - 1]} in Week ${weekNumber}`
  if (opts.atSave) {
    return (
      `${target} was filled while this generation was running (${taken} exercises — probably another ` +
      `generation for the same ${dayOfWeek == null ? "week" : "day"}). Nothing was saved, so it is not doubled.`
    )
  }
  return dayOfWeek == null
    ? `${target} already has ${taken} exercises. Clear them first or generate into a blank week.`
    : `${target} already has ${taken} exercises. Clear them first.`
}

// ─── Instruction compliance ─────────────────────────────────────────────────

/**
 * What the PLANNING agents (architect, selector) read on a rebuild:
 * the coach's instructions first, then the misses the first attempt made. Never
 * handed to the instruction parser or the enricher — those read only what the
 * coach wrote, so a pipeline message can never unlock or ban an exercise.
 */
export function appendComplianceFeedback(
  agentInstructions: string | undefined,
  feedback: string | null,
): string | undefined {
  if (!feedback) return agentInstructions
  return agentInstructions ? `${agentInstructions}\n\n${feedback}` : feedback
}

/**
 * The finished day/week as the instruction checker reads it: one row per
 * assignment, in calendar order then slot order. Name, pattern and muscles come
 * from the library; the prescription comes from the slot. An assignment whose
 * slot is not in the skeleton is skipped — it would not be saved either.
 */
export function buildCheckRows(
  weeks: ProgramWeek[],
  assignments: AssignedExercise[],
  library: CompressedExercise[],
): CheckDayRow[] {
  const byId = new Map(library.map((e) => [e.id, e]))
  const bySlot = new Map<string, AssignedExercise[]>()
  for (const a of assignments) bySlot.set(a.slot_id, [...(bySlot.get(a.slot_id) ?? []), a])

  const rows: CheckDayRow[] = []
  for (const week of weeks) {
    const days = [...week.days].sort((a, b) => a.day_of_week - b.day_of_week)
    for (const day of days) {
      let order = 0
      for (const slot of day.slots) {
        for (const a of bySlot.get(slot.slot_id) ?? []) {
          const ex = byId.get(a.exercise_id)
          rows.push({
            day_of_week: day.day_of_week,
            order: order++,
            exercise_id: a.exercise_id,
            name: ex?.name ?? a.exercise_name,
            movement_pattern: ex?.movement_pattern ?? null,
            primary_muscles: ex?.primary_muscles ?? [],
            role: slot.role,
            sets: slot.sets ?? null,
            reps: slot.reps ?? null,
            rest_seconds: slot.rest_seconds ?? null,
            tempo: slot.tempo ?? null,
            rpe: slot.rpe_target ?? null,
            intent: ex?.training_intent ?? [],
          })
        }
      }
    }
  }
  return rows
}

/**
 * One built day/week that has NOT been saved yet. `save` writes it — exactly
 * once per generation, for whichever attempt the compliance check keeps.
 * `cancelled` is what to return instead if the job is cancelled before that
 * save. `earlyResult` is the cancellation exit mid-build, which saves nothing.
 */
export type WeekAttempt =
  | {
      durationMs: number
      earlyResult: WeekGenerationResult
      save?: undefined
      cancelled?: undefined
      checkInput?: undefined
    }
  | {
      durationMs: number
      earlyResult: null
      save: (check: InstructionCheck | null) => Promise<WeekGenerationResult>
      cancelled: () => WeekGenerationResult
      checkInput: CheckInput
    }

/**
 * Build once, check, maybe rebuild once, then save exactly one attempt. Pure
 * over its dependencies so the order of these steps is testable without the
 * pipeline; generateWeekSync supplies the real ones.
 */
export async function generateWithCompliance(deps: {
  /** null = the first attempt; otherwise the first attempt's misses. */
  build: (feedback: string | null) => Promise<WeekAttempt>
  /** False when there are no instructions and no pool: nothing to check. */
  needsCheck: boolean
  runCheck: (input: CheckInput, isFirst: boolean) => Promise<InstructionCheck>
  remainingMs: () => number | null
  isCancelled: () => Promise<boolean>
  progress: (detail: string) => Promise<void>
  log?: (msg: string) => void
}): Promise<WeekGenerationResult> {
  const first = await deps.build(null)
  if (first.earlyResult) return first.earlyResult

  // Nothing to check against. No model call.
  if (!deps.needsCheck) return first.save(null)

  const { attempt, check } = await runWithComplianceCheck<WeekAttempt>({
    build: async (feedback) => {
      if (feedback === null) return first
      await deps.progress("Rebuilding to follow your instructions")
      return deps.build(feedback)
    },
    check: async (a) => {
      if (a.earlyResult) return { status: "unchecked", items: [], rebuilt: false, rebuild_reason: null, note: null }
      await deps.progress(`Checking the ${a.checkInput.scope} against your instructions`)
      return deps.runCheck(a.checkInput, a === first)
    },
    remainingMs: deps.remainingMs,
    isCancelled: deps.isCancelled,
    log: deps.log,
  })
  if (attempt.earlyResult) return attempt.earlyResult
  // The check and a rebuild take time; a coach who cancelled meanwhile gets
  // nothing written.
  if (await deps.isCancelled()) return attempt.cancelled()
  return attempt.save(check)
}

// ─── Pipeline ───────────────────────────────────────────────────────────────

/**
 * Build the day/week once, check it against the coach's instructions, rebuild
 * it once with the misses as feedback if any instruction was missed and there is
 * time, then save the better attempt. Nothing is saved before the check, so a
 * rebuild of a single day still sees that day empty.
 */
export async function generateWeekSync(
  request: WeekGenerationRequest,
  requestedBy: string,
  firebaseJobId?: string,
  /**
   * Optional wall-clock budget. When supplied, every model call is abortable and
   * each expensive stage is gated on remaining time, so an over-long run fails
   * loudly instead of being hard-killed mid-flight (which left the job wedged in
   * "processing" forever — see lib/deadline.ts).
   */
  deadline?: Deadline,
): Promise<WeekGenerationResult> {
  const updateJobProgress = createJobProgressUpdater(firebaseJobId, 5)
  return generateWithCompliance({
    build: (feedback) => buildWeekAttempt(request, requestedBy, firebaseJobId, deadline, feedback),
    needsCheck: !!request.admin_instructions?.trim() || !!request.pool_exercise_ids?.length,
    // The judge and the rebuild gate both leave the save its reserve, so
    // running out of time keeps the finished day instead of failing the job.
    runCheck: (input, isFirst) => checkWithinBudget(input, deadline, { keepOnTimeout: isFirst }),
    remainingMs: () => (deadline ? deadline.remainingMs() - SAVE_RESERVE_MS : null),
    isCancelled: createCancellationChecker(firebaseJobId),
    progress: (detail) => updateJobProgress("selecting_exercises", 4, detail),
    log: (m) => console.log(`[week-orchestrator] ${m}`),
  })
}

async function buildWeekAttempt(
  request: WeekGenerationRequest,
  requestedBy: string,
  firebaseJobId: string | undefined,
  deadline: Deadline | undefined,
  /** The first attempt's misses, for the planning agents on a rebuild. null on the first attempt. */
  complianceFeedback: string | null,
): Promise<WeekAttempt> {
  console.log("[week-orchestrator] Starting generateWeekSync", {
    program_id: request.program_id,
    client_id: request.client_id,
    assignment_id: request.assignment_id,
  })

  const startTime = Date.now()
  const tokenUsage = { architect: 0, selector: 0, total: 0, cache_creation: 0, cache_read: 0 }

  const updateJobProgress = createJobProgressUpdater(firebaseJobId, 5)
  const checkCancelled = createCancellationChecker(firebaseJobId)
  // The cancellation exits: nothing built, nothing to check, nothing saved.
  const early = (result: WeekGenerationResult): WeekAttempt => ({
    durationMs: Date.now() - startTime,
    earlyResult: result,
  })

  // ── Step 1: Fetch program context ──────────────────────────────────────

  await updateJobProgress("fetching_context", 1, "Loading program data & client logs")

  const favoritesEnabled = await getSetting<boolean>("exercise_favorites_ai_enabled", true)
  const learnFromEdits = await getSetting<boolean>("ai_learn_from_edits_enabled", true)
  const [program, existingExercises, fullLibrary, coachPolicy, coachUsage, clientUsage, favoriteIds, blockedIds, editRows] =
    await Promise.all([
      getProgramById(request.program_id),
      getProgramExercises(request.program_id),
      getExercisesForAI(),
      getCoachPolicyFromFn(requestedBy).catch((e) => {
        console.warn("[week-orchestrator] coach policy fetch failed:", e instanceof Error ? e.message : e)
        return null
      }),
      getCoachRecentUsageFromFn(requestedBy, 60).catch(() => new Map<string, number>()),
      request.client_id
        ? getClientRecentUsageFromFn(request.client_id, 90).catch(() => new Map<string, number>())
        : Promise.resolve(new Map<string, number>()),
      favoritesEnabled && request.client_id
        ? getClientFavoriteExerciseIds(request.client_id).catch(() => new Set<string>())
        : Promise.resolve(new Set<string>()),
      getBlockedExerciseIdsFromFn(requestedBy, request.client_id ?? null).catch((e) => {
        console.warn("[week-orchestrator] blocklist fetch failed:", e instanceof Error ? e.message : e)
        return new Set<string>()
      }),
      learnFromEdits
        ? getCoachEditRowsFromFn(requestedBy).catch((e) => {
            console.warn("[week-orchestrator] edit-learning fetch failed:", e instanceof Error ? e.message : e)
            return [] as LessonEdit[]
          })
        : Promise.resolve([] as LessonEdit[]),
    ])
  console.log(
    `[week-orchestrator] policy: ${coachPolicy ? "loaded" : "none"}, coach usage: ${coachUsage.size}, client usage: ${clientUsage.size}, blocked: ${blockedIds.size}, edits read: ${editRows.length}`,
  )

  // Exercise Pool — preferred (default) biases the AI toward the coach's
  // curated set without hard-restricting the library; strict only allows
  // exercises in the pool.
  const poolIds = request.pool_exercise_ids
  const poolMode = request.pool_mode ?? "preferred"
  const allExercises = applyPoolFilter(fullLibrary, poolIds, "week-orchestrator", poolMode)
  const preferredIds = poolIds && poolIds.length > 0 && poolMode === "preferred" ? new Set(poolIds) : undefined
  // poolActive only when STRICT — preferred mode keeps the full library available.
  // Declared early because the equipment + cross-day-dedup filters below branch on it.
  const poolActive = !!poolIds && poolIds.length > 0 && poolMode === "strict"

  // Client data is optional — programs without assignments can still use AI generation
  // Skip profile fetch when coach has opted to ignore it
  const profile = request.client_id && !request.ignore_profile ? await getClientProfile(request.client_id) : null
  // What this coach's own changes to past AI programs teach: shortlist scores, plus the marks and the note the
  // selector reads (edit-learning.ts).
  // Read for THIS athlete (the recorded level only): an edit made for a client at another level does not count.
  const learning = learningFrom(editRows, fullLibrary, {
    level: (profile?.experience_level as string | null | undefined) ?? null,
  })
  const editScores = learning.scores
  console.log(
    `[week-orchestrator] Learned from ${editRows.length} edits: ${learning.lessons.avoid.length} avoid, ` +
      `${learning.lessons.prefer.length} prefer, ${learning.lessons.tendencies.length} tendencies`,
  )
  const clientName = request.client_id ? await getClientName(request.client_id) : "Unassigned"

  // Determine whether we're filling a blank existing week or appending a new one
  const isSingleDay = !!request.target_day_of_week
  const isFillingBlank = !!request.target_week_number && request.target_week_number <= (program.duration_weeks ?? 1)
  const newWeekNumber = request.target_week_number ?? (program.duration_weeks ?? 1) + 1

  // A blank week being filled, or one day, must be empty. Checked again right
  // before the save (see `save`), because a run takes minutes and a second run
  // on the same target can finish first.
  const mustBeEmpty = isSingleDay || isFillingBlank
  const targetDay = isSingleDay ? request.target_day_of_week! : null
  if (mustBeEmpty) {
    const conflict = targetConflict(existingExercises, newWeekNumber, targetDay)
    if (conflict) throw new Error(conflict)
  }

  // Get unique exercise IDs from the program for progress lookup
  const programExerciseIds = [...new Set(existingExercises.map((pe: { exercise_id: string }) => pe.exercise_id))]
  const recentProgress = request.client_id ? await getRecentProgress(request.client_id, programExerciseIds) : []

  const logQuality = computeRpeLogQuality(recentProgress as Array<{ rpe?: number | null; weight_kg?: number | null }>)
  const lowQuality = logQuality.sample_size > 0 && logQuality.quality < 0.5
  console.log(
    `[week-orchestrator] log quality: ${(logQuality.quality * 100).toFixed(0)}% (n=${logQuality.sample_size})${lowQuality ? " — LOW: skip autoregulation" : ""}`,
  )

  // Build compact summary of ALL weeks (focus/theme only) for full progression context
  const weekFocusSummary = buildWeekFocusSummary(existingExercises)

  // Detailed exercises from the 3 weeks before the target week for structure matching
  const recentWeeksDetailed = existingExercises.filter(
    (pe: { week_number: number }) => pe.week_number >= Math.max(1, newWeekNumber - 3) && pe.week_number < newWeekNumber,
  )

  // Keep lastTwoWeeks alias for exercise rotation logic below
  const lastTwoWeeks = recentWeeksDetailed

  const programSummary = {
    name: program.name,
    split_type: program.split_type,
    periodization: program.periodization,
    duration_weeks: program.duration_weeks,
    sessions_per_week: program.sessions_per_week,
    difficulty: program.difficulty,
    category: program.category,
  }

  // Format recent weeks as detailed structure
  const weekStructure = recentWeeksDetailed.map((pe: Record<string, unknown>) => ({
    week: pe.week_number,
    day: pe.day_of_week,
    order: pe.order_index,
    exercise: (pe.exercises as { name?: string })?.name ?? "Unknown",
    exercise_id: pe.exercise_id,
    sets: pe.sets,
    reps: pe.reps,
    rpe: pe.rpe_target,
    // Cleaned so an old cue in the last block's tempo is not copied into the next week.
    tempo: cleanTempo(pe.tempo as string | null),
    technique: pe.technique,
    group_tag: pe.group_tag,
    rest: pe.rest_seconds,
  }))

  // Format progress data
  const progressSummary = recentProgress.slice(0, 30).map((p: Record<string, unknown>) => ({
    exercise: (p.exercises as { name?: string })?.name ?? "Unknown",
    exercise_id: p.exercise_id,
    sets_completed: p.sets_completed,
    reps_completed: p.reps_completed,
    weight_kg: p.weight_kg,
    rpe: p.rpe,
    date: p.completed_at,
  }))

  const profileContext =
    buildProfileContext(profile) ??
    (request.ignore_profile
      ? "Coach-directed mode — client profile intentionally ignored. Rely on coach instructions and program context."
      : "No profile available")
  const athlete = buildAthleteContext(profile)
  // Resolve client difficulty for filtering and ceiling construction
  const clientDifficultyLevel = resolveClientDifficulty(profile, request.ignore_profile)

  await updateJobProgress(
    "context_loaded",
    2,
    `${existingExercises.length} exercises, ${recentProgress.length} logs loaded`,
  )

  if (await checkCancelled()) {
    return early({
      new_week_number: newWeekNumber,
      exercises_added: 0,
      token_usage: tokenUsage,
      duration_ms: Date.now() - startTime,
      warnings: [],
      instructions_used: null,
      instruction_check: null,
    })
  }

  // ── Step 2: Agent 1 — Week/Day Architect ─────────────────────────────

  const targetDayName = isSingleDay ? DAY_NAMES[request.target_day_of_week! - 1] : null
  await updateJobProgress(
    "designing_week",
    3,
    isSingleDay ? `Designing ${targetDayName} for Week ${newWeekNumber}` : `Designing Week ${newWeekNumber}`,
  )

  // Build context about other days already in this week (for single-day mode)
  const sameWeekOtherDays = isSingleDay
    ? existingExercises
        .filter(
          (pe: { week_number: number; day_of_week: number }) =>
            pe.week_number === newWeekNumber && pe.day_of_week !== request.target_day_of_week,
        )
        .map((pe: Record<string, unknown>) => ({
          day: pe.day_of_week,
          day_name: DAY_NAMES[(pe.day_of_week as number) - 1],
          exercise: (pe.exercises as { name?: string })?.name ?? "Unknown",
          movement_pattern: (pe.exercises as { movement_pattern?: string })?.movement_pattern,
          primary_muscles: (pe.exercises as { primary_muscles?: string[] })?.primary_muscles,
          sets: pe.sets,
          rpe: pe.rpe_target,
        }))
    : []

  // The coach's words plus Opus 5.5's reading of them as counts and areas.
  // `agentInstructions` is the original first, the rewrite beneath it, the
  // original winning any disagreement; `plannedInstructions` (below) adds any
  // rebuild feedback, and is what the two PLANNING agents read (architect,
  // selector). The enricher and the instruction parser below keep
  // `request.admin_instructions` alone, so neither a rewrite nor feedback can
  // ever unlock or ban an exercise.
  const instructionsUsed = await enrichCoachInstructions(
    request.admin_instructions,
    {
      scope: isSingleDay ? "day" : "week",
      targetLabel: isSingleDay ? `${targetDayName}, Week ${newWeekNumber}` : `Week ${newWeekNumber}`,
      splitType: String(program.split_type),
    },
    { signal: deadline?.signal },
  )
  const agentInstructions = buildAgentInstructions(request.admin_instructions, instructionsUsed)
  // On a rebuild, the first attempt's misses ride beneath the coach's words —
  // for the planning agents only (architect, selector).
  const plannedInstructions = appendComplianceFeedback(agentInstructions, complianceFeedback)
  if (instructionsUsed?.enriched) {
    console.log(`[week-orchestrator] Coach instructions enriched:\n${instructionsUsed.enriched}`)
  } else if (instructionsUsed?.note) {
    console.log(`[week-orchestrator] ${instructionsUsed.note}`)
  }

  const architectMessage = `## Program Overview
${JSON.stringify(programSummary)}

## Full Program Progression (week-by-week summary)
${weekFocusSummary.length > 0 ? JSON.stringify(weekFocusSummary) : "No previous weeks — this is Week 1."}

## Detailed Recent Weeks (last ${Math.min(3, program.duration_weeks ?? 1)} weeks — exercises, sets, reps)
${JSON.stringify(weekStructure)}
${
  isSingleDay && sameWeekOtherDays.length > 0
    ? `
## Other Days Already Programmed in Week ${newWeekNumber}
${JSON.stringify(sameWeekOtherDays)}
IMPORTANT: COMPLEMENT these days — do not load a movement pattern heavily (compound at RPE 8+) within 48 hours of a day that already does. On full_body and DUP programs, training the same patterns on several days is expected.`
    : ""
}

## Log Quality
${lowQuality ? `LOW (${(logQuality.quality * 100).toFixed(0)}% of ${logQuality.sample_size} recent logs include RPE). Do NOT autoregulate from these logs — keep each slot's prescription matching the prior week.` : `OK (${(logQuality.quality * 100).toFixed(0)}% of ${logQuality.sample_size} recent logs include RPE).`}

## Muscle names
target_muscles may only use these values: ${muscleVocabulary(fullLibrary).join(", ")}

## Client Profile
${profileContext}

## Client's Recent Performance Logs
${progressSummary.length > 0 ? JSON.stringify(progressSummary) : "No logs yet — client has not started training."}

## ${isSingleDay ? "Target Day" : "New Week Number"}
${isSingleDay ? `${targetDayName} (day_of_week=${request.target_day_of_week}) in Week ${newWeekNumber}` : newWeekNumber}

## Coach Instructions (ladder rank 3 — above every default, below safety)
${plannedInstructions || "No specific instructions — use standard progression logic based on the client's performance data."}
${plannedInstructions ? "\nYou MUST follow these instructions. Where they conflict with a default technique, structure or progression rule, the coach's instructions win — never over injury exclusions, the coach's equipment setting or blocked exercises." : ""}${buildPoolPatternSection(
    // Mirror the injury filter the selector applies below, so the architect is
    // never told the pool covers a pattern whose only exercises get injury-pruned.
    poolActive
      ? filterByInjuredJoints(
          allExercises,
          extractInjuredJoints(profile?.injury_details as Array<{ area?: string }> | undefined),
        )
      : allExercises,
    poolActive,
  )}${preferredIds ? buildPreferredPoolPlanSection(fullLibrary.filter((e) => preferredIds.has(e.id))) : ""}

${buildDesignDirective({
  isSingleDay,
  targetDayName,
  newWeekNumber,
  targetDayOfWeek: request.target_day_of_week ?? null,
  splitType: String(program.split_type),
  periodization: String(program.periodization),
  coachStatesCount: statesExerciseCount(request.admin_instructions),
  daySize: isSingleDay
    ? describeDaySize(existingExercises as Array<{ week_number: number; day_of_week: number }>, {
        targetWeek: newWeekNumber,
        targetDayOfWeek: request.target_day_of_week!,
        targetDayName: targetDayName!,
      })
    : null,
})}

IMPORTANT: Review the full program progression summary above. If the coach's instructions reference themes, focus areas, or progressions from previous weeks, ensure this ${isSingleDay ? "day" : "week"} builds on that trajectory logically. The coach may ask to maintain a theme while shifting emphasis (e.g., "keep lower leg focus but add glute work") — honor this by blending continuity with the new direction.`

  deadline?.assertLive("program architect")
  const architectResult = await callAgent<z.infer<typeof weekSkeletonSchema>>(
    buildArchitectPrompt(isSingleDay ? "day" : "week"),
    architectMessage,
    weekSkeletonSchema,
    { model: MODEL_PROGRAM_ARCHITECT, effort: PROGRAM_AGENT_EFFORT, cacheSystemPrompt: true, signal: deadline?.signal },
  )
  tokenUsage.architect = architectResult.tokens_used
  tokenUsage.cache_creation += architectResult.cache_creation_tokens ?? 0
  tokenUsage.cache_read += architectResult.cache_read_tokens ?? 0
  const skeleton = architectResult.content

  // Ensure the week number is correct
  if (skeleton.weeks.length > 0) {
    skeleton.weeks[0].week_number = newWeekNumber

    // In single-day mode, filter to only the target day
    if (isSingleDay) {
      skeleton.weeks[0].days = skeleton.weeks[0].days.filter((d) => d.day_of_week === request.target_day_of_week)
      // If AI didn't produce the right day, force it
      if (skeleton.weeks[0].days.length === 0) {
        throw new Error(`AI did not produce exercises for ${targetDayName}. Try again.`)
      }
    }

    // Guarantee unique day_of_week values before slot_ids are stamped — two
    // days sharing a day_of_week would produce colliding slot_ids and collapse
    // into one calendar day. (No-op in single-day mode: only one day remains.)
    const dayFixes = dedupeSkeletonDaysInPlace({ weeks: skeleton.weeks })
    if (dayFixes.length > 0) {
      console.warn(
        `[week-orchestrator] Architect emitted ${dayFixes.length} duplicate day(s); reassigned:`,
        dayFixes.map((f) => `wk${f.week_number} d${f.from_day}→d${f.to_day}`).join(", "),
      )
    }

    // Fix slot IDs to match the correct week number
    for (const day of skeleton.weeks[0].days) {
      day.slots = day.slots.map((slot, idx) => ({
        ...slot,
        slot_id: `w${newWeekNumber}d${day.day_of_week}s${idx + 1}`,
      }))
    }
  }

  if (muscleVocabulary(fullLibrary).length === 0) {
    console.warn(
      "[week-orchestrator] Muscle vocabulary is empty (no primary_muscles value has 3+ uses in the library) — target_muscles are kept as the architect wrote them this run",
    )
  }
  const slotChanges = normalizeSkeletonInPlace(skeleton.weeks, muscleVocabulary(fullLibrary))
  if (slotChanges.length > 0) {
    console.log(
      `[week-orchestrator] Normalised ${slotChanges.length} slot field(s): ` +
        slotChanges.map((c) => `${c.slot_id}.${c.field} ${JSON.stringify(c.from)}→${JSON.stringify(c.to)}`).join("; "),
    )
  }
  const pctStripped = stripUnrequestedIntensity(skeleton.weeks, request.admin_instructions)
  if (pctStripped.length > 0) {
    console.log(`[week-orchestrator] Cleared ${pctStripped.length} intensity_pct value(s) the coach did not give`)
  }

  if (!skeleton.total_sessions) {
    skeleton.total_sessions = skeleton.weeks.reduce((sum, w) => sum + w.days.length, 0)
  }

  const totalSlots = skeleton.weeks.reduce((sum, w) => sum + w.days.reduce((ds, d) => ds + d.slots.length, 0), 0)
  console.log(
    `[week-orchestrator] Week ${newWeekNumber} skeleton: ${totalSlots} slots across ${skeleton.weeks[0]?.days.length ?? 0} days`,
  )

  if (await checkCancelled()) {
    return early({
      new_week_number: newWeekNumber,
      exercises_added: 0,
      token_usage: tokenUsage,
      duration_ms: Date.now() - startTime,
      warnings: [],
      instructions_used: instructionsUsed,
      instruction_check: null,
    })
  }

  // ── Step 3: Agent 2 — Exercise Selector with Dedup Verification ────────

  await updateJobProgress("selecting_exercises", 4, `Selecting exercises for ${totalSlots} slots`)

  // An explicit empty override means "nothing at all" (a hotel room with no
  // gym) and must not fall through to the client's stored kit — see
  // resolveEffectiveEquipment for the full precedence.
  const exerciseIdSet = new Set(allExercises.map((e) => e.id))

  const policyInstructions = formatCoachPolicyAsInstructions(coachPolicy)
  // The instruction parser turns named exercises and equipment into unlock/ban
  // sets, so it reads only what the coach actually wrote (plus the studio policy).
  const combinedInstructions = [request.admin_instructions, policyInstructions].filter(Boolean).join("\n\n")

  // Coach instructions become concrete unlock/ban sets against the FULL library,
  // before any filtering narrows it — the exercises a coach names are exactly the
  // ones the profile-derived filters tend to remove.
  const instructionIntent = await extractInstructionIntent(combinedInstructions)
  const intentResolution = resolveIntentToExerciseIds(instructionIntent, allExercises)
  const unlockedIds = intentResolution.unlockedIds
  const resolvedEquipment = resolveEffectiveEquipment({
    override: request.equipment_override,
    // No profile (no client, or "ignore profile") is UNKNOWN equipment, not none.
    profileEquipment: profile ? (profile.available_equipment ?? []) : null,
    defaultEquipment: coachPolicy?.default_equipment,
    libraryEquipment: libraryEquipmentOf(fullLibrary),
    intentRequired: instructionIntent.required_equipment,
    intentOnly: instructionIntent.only_equipment,
  })
  const effectiveEquipment = resolvedEquipment.equipment
  console.log(
    `[week-orchestrator] Equipment source=${resolvedEquipment.source} strict=${resolvedEquipment.strict}: ` +
      (resolvedEquipment.source === "unknown"
        ? `UNKNOWN (no client profile) — all ${effectiveEquipment.length} library items count as available`
        : effectiveEquipment.length > 0
          ? effectiveEquipment.join(", ")
          : "NOTHING (bodyweight only)"),
  )
  // A Preferred pool passes the GUESS-based filters the way a named exercise
  // does; an explicit equipment setting still binds it (withPreferredPool).
  const guessBypassIds = withPreferredPool(unlockedIds, preferredIds)
  console.log(
    `[week-orchestrator] Instruction intent: ${unlockedIds.size} unlocked, ${intentResolution.bannedIds.size} banned` +
      (intentResolution.unmatched.length > 0 ? `, unmatched: ${intentResolution.unmatched.join("; ")}` : ""),
  )
  // What the coach asked for by name, in their own words (not the studio policy).
  // One list feeds the shortlist cut, the selector's note and the check, so the
  // check never fails a week for something the selector was never told about.
  const coachNamed = coachNamedMatches(intentResolution.matched, request.admin_instructions, intentResolution.bannedIds)

  // 2026-10-04: the week-scoped analyzer ran AFTER the architect and nothing
  // checked its output; only training_age_category reached code (the filter).
  const analysis: ProfileAnalysis = {
    recommended_split: program.split_type as ProfileAnalysis["recommended_split"],
    recommended_periodization: program.periodization as ProfileAnalysis["recommended_periodization"],
    volume_targets: [{ muscle_group: "full_body", sets_per_week: 12, priority: "medium" }],
    exercise_constraints: [],
    session_structure: {
      warm_up_minutes: 5,
      main_work_minutes: 45,
      cool_down_minutes: 5,
      total_exercises: 6,
      compound_count: 3,
      isolation_count: 3,
    },
    training_age_category: (clientDifficultyLevel === "beginner"
      ? "novice"
      : clientDifficultyLevel) as ProfileAnalysis["training_age_category"],
    technique_plan: [
      {
        week_number: newWeekNumber,
        allowed_techniques: ["straight_set"],
        default_technique: "straight_set",
        notes: "code",
      },
    ],
    difficulty_ceiling: difficultyCeilingFor(clientDifficultyLevel, [newWeekNumber]),
    notes: "",
  }

  // Apply hard-exclusion difficulty filter + earned-progression filter for this week.
  // Mirrors the main orchestrator — beginners never see intermediate/advanced
  // exercises in weeks 1-2; low-score intermediates unlock from week 3.
  // Skipped in strict pool mode: the coach hand-picked these exact exercises for
  // this client, so pruning them by difficulty would starve an already-small pool.
  let exercisesForSelection = poolActive
    ? allExercises
    : filterByDifficultyLevel(allExercises, clientDifficultyLevel, guessBypassIds)
  if (!poolActive) {
    exercisesForSelection = filterByProgressionPhase(
      exercisesForSelection,
      clientDifficultyLevel,
      newWeekNumber,
      guessBypassIds,
    )
  }
  console.log(
    `[week-orchestrator] Difficulty filter (${clientDifficultyLevel}, week ${newWeekNumber}): ${allExercises.length} -> ${exercisesForSelection.length}${poolActive ? " (skipped — strict pool)" : ""}`,
  )

  // Apply injury-aware joint filtering
  const injuredJoints = extractInjuredJoints(profile?.injury_details as Array<{ area?: string }> | undefined)
  if (injuredJoints.length > 0) {
    exercisesForSelection = filterByInjuredJoints(exercisesForSelection, injuredJoints)
    console.log(`[week-orchestrator] Joint injury filter: removed high-load exercises on: ${injuredJoints.join(", ")}`)
  }

  // Hard-exclude exercises requiring unavailable equipment — same list the
  // validator enforces, so the candidate pool and validateProgram agree.
  // Skipped in strict pool mode: the coach curated the pool, so honor it over the
  // (often empty) equipment profile of an unassigned template program.
  {
    const beforeCount = exercisesForSelection.length
    exercisesForSelection = filterCandidateEquipment(
      exercisesForSelection,
      effectiveEquipment,
      poolActive,
      resolvedEquipment.strict ? unlockedIds : guessBypassIds,
      resolvedEquipment.strict,
    )
    if (exercisesForSelection.length !== beforeCount) {
      console.log(
        `[week-orchestrator] Equipment filter: ${beforeCount} -> ${exercisesForSelection.length} (available: ${effectiveEquipment.length > 0 ? effectiveEquipment.join(", ") : "none/bodyweight-only"})`,
      )
    } else if (poolActive) {
      console.log(
        `[week-orchestrator] Equipment filter skipped (strict pool) — honoring ${exercisesForSelection.length} curated exercises`,
      )
    }
  }

  // NOTE: the strict-pool "no usable exercises" guard used to sit here. It now
  // lives below the excludeIds union, because blocks can empty a pool that this
  // point in the pipeline still sees as populated.

  // Build dedup context from exercises within DEDUP_CONTEXT_WINDOW_WEEKS of the
  // target week (both directions, so filling an earlier blank week still sees
  // later weeks that already exist) — see constant comment for why this is
  // windowed rather than the full program history.
  // The coach's pool is left out: a pool exercise is never "too recent" to use (withoutPoolHistory).
  // ...and so are exercises the coach named specifically (specificNamedIds).
  // ...and the program's staples, saved with the request that generated it: a continuation week
  // or a later "Generate week" keeps them on schedule. A single day does not place them.
  const staples = staplesFromParams(program.ai_generation_params)
  const dueStaples = isSingleDay ? [] : staplesDueInWeek(staples, newWeekNumber)
  const historyExemptIds = [...(poolIds ?? []), ...specificNamedIds(coachNamed), ...staples.map((s) => s.exercise_id)]
  const priorExercisesForDedup = withoutPoolHistory(buildDedupSourceExercises(existingExercises, newWeekNumber), historyExemptIds)

  const priorContext = buildPriorContextFromExistingExercises(priorExercisesForDedup)
  console.log(
    `[week-orchestrator] Dedup context: ${priorContext.anchor_exercises.size} anchors, ${priorContext.used_accessory_exercises.size} accessory groups, ${priorContext.exercise_week_map.size} total unique exercises`,
  )

  // Cross-day variety exclusion — relaxed in strict pool mode so a small curated
  // pool can recur across days instead of being starved to one or two candidates.
  // Cross-day variety exclusions, plus anything the coach explicitly banned in
  // this run's instructions, plus the persistent blocklist.
  //
  // Blocks are NOT relaxed for strict pool mode the way cross-day exclusion is.
  // A block is an explicit standing instruction from the coach and outranks the
  // pool: the pool says "prefer these", a block says "never this".
  const { excludeIds, candidates: candidatesAfterExclusions, poolExhausted } = planExclusions({
    candidates: exercisesForSelection,
    crossDayExcludeIds: resolveCrossDayExcludeIds(priorContext, VARIETY_ROLES, poolActive),
    instructionBannedIds: intentResolution.bannedIds,
    blockedIds,
    poolActive,
  })
  console.log(
    `[week-orchestrator] excludeIds: ${excludeIds.size} ids hard-pruned from candidate library (${blockedIds.size} blocked)${poolActive ? " (cross-day exclusion relaxed for strict pool; blocks are not)" : ""}`,
  )

  // A strict pool that matched no usable exercises is a dead end — fail with an
  // actionable message instead of letting the selector run on an empty library
  // and silently persisting a blank day/week.
  //
  // Measured AFTER excludeIds, because blocks can empty a pool that the pool
  // filter alone left populated.
  if (poolExhausted) {
    throw new Error(
      `Exercise Pool matched no usable exercises for ${isSingleDay ? targetDayName : `Week ${newWeekNumber}`}: ` +
        `the pool selections may reference removed exercises, every pool exercise may be blocked, or all are ` +
        `excluded for this client (injury filter). Update the pool, remove a block, or switch it to Preferred mode.`,
    )
  }

  // Coerce any slot pattern the surviving candidates can't fill onto the nearest
  // pattern they CAN. The architect plans from split conventions and can demand
  // patterns (carry, locomotion, …) that a small curated pool — or the coach's
  // blocklist — has emptied. Without this the generation hard-fails even though
  // the coach's setup is fine.
  if (poolActive || blockedIds.size > 0) {
    const remaps = remapUncoveredSlotPatterns(skeleton.weeks, candidatesAfterExclusions)
    if (remaps.length > 0) {
      console.log(
        `[week-orchestrator] Remapped ${remaps.length} slot pattern(s) to available coverage:`,
        remaps.map((r) => `${r.slot_id} ${r.from}→${r.to}`).join(", "),
      )
    }
  }

  const filterOptions = {
    poolActive,
    coachUsage,
    clientUsage,
    excludeIds,
    preferredIds,
    favoriteIds,
    editScores,
    namedGroups: coachNamed,
    mmrLambda: 0.7,
    // The job id is unique per generation, so pressing "AI Fill Week" twice
    // gives different exercise choices. week-generation.ts always supplies one;
    // the fallback is stable-by-design for direct invocations (tests), where
    // reproducibility is worth more than variety.
    seed: firebaseJobId ?? `${request.program_id}:w${newWeekNumber}`,
  }
  let filtered: CompressedExercise[]
  try {
    filtered = await semanticFilterExercises(exercisesForSelection, skeleton, effectiveEquipment, analysis, filterOptions)
  } catch {
    filtered = scoreAndFilterExercises(exercisesForSelection, skeleton, effectiveEquipment, analysis, filterOptions)
  }
  // Last-resort guard in strict pool mode. After the architect is told the
  // pool's patterns AND uncovered slots are remapped above, this should never
  // fire — but if it somehow does, an actionable message beats a
  // duplicate-laden day or a cryptic empty-selection Zod failure. Skipped when
  // the pool has no patterned exercises at all (nothing to match against —
  // let the selector pick by name/role instead).
  if (poolActive && exercisesForSelection.some((e) => e.movement_pattern)) {
    const uncovered = findUncoveredPatterns(skeleton.weeks, filtered)
    if (uncovered.length > 0) {
      throw new Error(
        `Exercise Pool too small for ${isSingleDay ? targetDayName : `Week ${newWeekNumber}`}: ` +
          `no pool exercises match required movement pattern(s): ${uncovered.join(", ")}. ` +
          `Add pool exercises covering these patterns, or switch the pool to Preferred mode.`,
      )
    }
  }

  // ── Coach-facing warnings ───────────────────────────────────────────────
  // Everything below used to be console.log only. A generation that silently
  // shipped duplicate exercises (because the pool couldn't cover the slots) was
  // indistinguishable from a clean one until someone read the workout. These
  // ride back on the job result and render in the generate dialog.
  const warnings: string[] = []

  // Pool attrition — the coach picked N, the selector got M. After the
  // embedding-index fix this should only ever be an explicit exclusion (injury
  // filter, coach ban), never a silent drop; say which so an unexpected gap is
  // visible rather than inferred from a duplicate-laden week weeks later.
  if (poolActive && poolIds) {
    const lost = poolIds.length - filtered.length
    if (lost > 0) {
      warnings.push(
        `Exercise Pool: ${filtered.length} of your ${poolIds.length} selected exercises reached the AI ` +
          `(${lost} excluded by the injury filter, a coach ban, or because they are no longer in the library).`,
      )
    }
  }

  // Pool vs working slots — pure arithmetic, and the actual cause of the
  // Matthew C week-3 duplicates. Fewer usable exercises than slots that each
  // need a DISTINCT exercise means repeats are unavoidable, not a model error.
  const workingSlots = skeleton.weeks[0] ? countWorkingSlots(skeleton.weeks[0]) : 0
  if (poolActive && workingSlots > filtered.length) {
    warnings.push(
      `Exercise Pool covers ${filtered.length} of ${workingSlots} working slots for ` +
        `${isSingleDay ? targetDayName : `Week ${newWeekNumber}`} — at least ` +
        `${workingSlots - filtered.length} slot(s) must repeat an exercise. ` +
        `Add more exercises to the pool, or switch it to Preferred mode.`,
    )
  }

  // Exercises too easy for this athlete, and pure mobility drills, are marked so the selector keeps them to
  // warm-up, activation and cool-down slots (working-slots.ts). The coach's own words decide the mobility
  // cap, not the studio policy; a strict pool, and anything named, pooled or made a staple, is never marked.
  const workingSlotRules: WorkingSlotRules = {
    floor: poolActive ? null : floorTierFor(profile?.experience_level as string | null | undefined, profile?.movement_confidence as string | null | undefined),
    capFiller: !poolActive && !asksForPrepWork(request.admin_instructions),
  }
  // What the coach named, pooled or made a staple for THIS week outranks the history: never marked "avoid".
  const programChoiceIds = new Set([...unlockedIds, ...(preferredIds ?? []), ...historyExemptIds])
  const coachMarks = coachMarksFor(learning.lessons, programChoiceIds)
  // An exercise the coach keeps putting into programs themselves is never marked prep-only either.
  const prepOnly = skeleton.weeks[0]
    ? prepOnlyIds(filtered, skeleton.weeks[0], workingSlotRules, {
        avoidIds: priorContext.excluded_exercise_ids,
        exemptIds: new Set([...programChoiceIds, ...learning.lessons.prefer.map((item) => item.exercise_id)]),
      })
    : new Set<string>()
  console.log(
    `[week-orchestrator] Working slots: floor=${workingSlotRules.floor ?? "none"}, mobility drills ${workingSlotRules.capFiller ? "kept to prep slots" : "allowed (coach asked, or strict pool)"}; ${prepOnly.size} of ${filtered.length} library exercises marked prep-only`,
  )
  const exerciseLibrary = formatLibraryWithPrepOnly(filtered, prepOnly, coachMarks)

  // effectiveEquipment, NOT the profile: telling the selector it has a full gym
  // while handing it a bodyweight-only library is the contradiction that
  // produced the original bug.
  const constraintsContext = JSON.stringify({
    available_equipment: effectiveEquipment,
    client_difficulty: clientDifficultyLevel,
    athlete: buildAthleteContext(profile),
  })

  // Exercise Selector with dedup retry loop
  let assignment: ExerciseAssignment | null = null
  // Accumulated across retries and day-chunks — see the strip site below.
  let hallucinatedIdCount = 0

  // Invariant across the retry loop — request-level inputs don't change between attempts.
  const coachInstructionsSection = buildCoachInstructionsSection(plannedInstructions)
  const poolNote = buildPoolNote(
    poolIds,
    filtered.length,
    poolMode,
    poolIds?.length,
    preferredIds ? fullLibrary.filter((e) => preferredIds.has(e.id)).map((e) => ({ id: e.id, name: e.name })) : undefined,
  )
  const namedNote = buildNamedNote(coachNamed, filtered, isSingleDay ? "day" : "week")

  // Stable across attempts AND day-chunks: the multi-KB blocks (library, prior
  // context) live in the cached prefix so Anthropic prefix caching pays on
  // every later call; the small skeleton rides the variable suffix. (2026-08-03:
  // a 60-slot single-call selector burned all attempts and the 450s budget —
  // big weeks now run one day per call, see selector-chunking.ts.)
  const selectorCachedPrefix = `Constraints:\n${constraintsContext}\n\nExercise Library (${filtered.length} exercises):\n${exerciseLibrary}${formatLessonsNote(learning.lessons)}\n\n${priorContext.prompt_text}${coachInstructionsSection}${poolNote}${namedNote}${stapleNote(dueStaples, candidatesAfterExclusions)}\n\nIMPORTANT: EVERY working exercise (compounds, accessories, isolations) MUST be DIFFERENT from prior weeks. Use the AVOID list above — do NOT reuse any exercise_id from that list. For compound slots, pick a DIFFERENT exercise that trains the SAME movement pattern and muscles. WARM-UP and COOL-DOWN slots may stay consistent.`

  type WeekScope = (typeof skeleton.weeks)[number]

  const runSelectorPass = async (
    passSkeleton: typeof skeleton,
    weekScope: WeekScope,
    alreadySection: string,
    passLabel: string,
  ): Promise<ExerciseAssignment> => {
    const labelSuffix = passLabel ? ` — ${passLabel}` : ""
    let passAssignment: ExerciseAssignment | null = null
    // The attempt that filled the most slots. A retry can come back SHORTER than
    // the attempt it replaced, and the last attempt is not automatically the best.
    let bestAssignment: ExerciseAssignment | null = null
    for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
      let feedbackSection = ""
      if (attempt > 0 && passAssignment) {
        // Verify the previous attempt's dedup compliance against prior weeks
        const dedupResult = verifyWeekAgainstExisting(passAssignment.assignments, weekScope, priorContext)
        const withinResult = verifyWithinWeekDuplicates(passAssignment.assignments, weekScope)

        const crossWeekIssues = dedupResult.issues.filter((i) => i.severity === "error").map((i) => `- ${i.message}`)
        const withinWeekIssues = withinResult.issues.map((i) => `- ${i.message}`)

        const sections: string[] = []
        // First, because an empty slot is the worst of the three outcomes.
        const missingFeedback = buildUnassignedSlotsFeedback(findUnassignedSlots(passAssignment.assignments, weekScope))
        if (missingFeedback) sections.push(missingFeedback)
        if (withinWeekIssues.length > 0) {
          sections.push(
            `WITHIN-WEEK DUPLICATES DETECTED — the same exercise was used multiple times in the SAME week:\n${withinWeekIssues.join("\n")}\n\nEvery working slot must have a UNIQUE exercise_id. Replace duplicates with DIFFERENT exercises that still match each slot's movement_pattern, target_muscles, and role — vary by equipment (dumbbell→cable→machine), stance (bilateral→unilateral), angle, or training intent.`,
          )
        }
        const missFeedback = buildMissFeedback(findWorkingSlotMisses(passAssignment.assignments, weekScope, prepOnly))
        if (missFeedback) sections.push(missFeedback)
        if (crossWeekIssues.length > 0) {
          sections.push(
            `CROSS-WEEK REPETITION DETECTED — you MUST choose DIFFERENT exercises than prior weeks:\n${crossWeekIssues.join("\n")}\n\nSelect alternatives from the library that STILL MATCH the slot's movement_pattern, target_muscles, and role — but use a different exercise_id. Do NOT pick random exercises just to avoid repetition. Vary by equipment (dumbbell→cable→machine), angle, or stance while keeping the same training purpose.`,
          )
        }
        if (sections.length > 0) feedbackSection = `\n\n${sections.join("\n\n")}`
      }

      const selectorVariableSuffix = `Program Skeleton (Week ${newWeekNumber}${passLabel ? `, ${passLabel}` : ""}):\n${JSON.stringify(passSkeleton)}${alreadySection}${feedbackSection}\n\nBegin.`

      // Outside the try: a spent budget must end the loop, not become another attempt.
      deadline?.assertLive(`exercise selector${labelSuffix} (attempt ${attempt + 1}/${MAX_RETRIES + 1})`)
      try {
        console.log(`[week-orchestrator] Exercise selector${labelSuffix} attempt ${attempt + 1}/${MAX_RETRIES + 1}...`)
        const selectorResult = await callAgent<ExerciseAssignment>(
          EXERCISE_SELECTOR_PROMPT,
          selectorVariableSuffix,
          exerciseAssignmentSchema,
          {
            model: MODEL_EXERCISE_SELECTOR,
            effort: PROGRAM_AGENT_EFFORT,
            cacheSystemPrompt: true,
            cachedUserPrefix: selectorCachedPrefix,
            signal: deadline?.signal,
          },
        )
        tokenUsage.selector += selectorResult.tokens_used
        tokenUsage.cache_creation += selectorResult.cache_creation_tokens ?? 0
        tokenUsage.cache_read += selectorResult.cache_read_tokens ?? 0
        passAssignment = selectorResult.content

        // Strip hallucinated exercise IDs
        const validCount = passAssignment.assignments.length
        passAssignment.assignments = passAssignment.assignments.filter((a) => exerciseIdSet.has(a.exercise_id))
        const strippedCount = validCount - passAssignment.assignments.length
        if (strippedCount > 0) {
          console.warn(`[week-orchestrator] Stripped ${strippedCount} hallucinated exercise IDs`)
          // The day is now SHORT by that many slots and nothing else says so.
          // Before 2026-09-21 this was a console line only, so a coach received
          // a day with a hole in it and no indication anything had gone wrong.
          hallucinatedIdCount += strippedCount
        }

        bestAssignment = pickMoreComplete(bestAssignment, passAssignment, weekScope)

        // Every slot filled? Nothing else checked this, so a selector that
        // returned 1 of 12 passed straight through to the save.
        const unassigned = findUnassignedSlots(passAssignment.assignments, weekScope)
        const slotCount = weekScope.days.reduce((n, d) => n + d.slots.length, 0)
        if (unassigned.length > 0) {
          console.warn(
            `[week-orchestrator] Selector${labelSuffix} left ${unassigned.length} of ${slotCount} slot(s) empty: ` +
              `${unassigned.map((u) => u.slot_id).join(", ")}` +
              (passAssignment.substitution_notes.length > 0
                ? `\n  substitution_notes: ${passAssignment.substitution_notes.join(" | ")}`
                : ""),
          )
        }

        // Verify dedup compliance — both cross-week AND within-week duplicates
        const dedupResult = verifyWeekAgainstExisting(passAssignment.assignments, weekScope, priorContext)
        const withinResult = verifyWithinWeekDuplicates(passAssignment.assignments, weekScope)
        console.log(`[week-orchestrator] Dedup verification${labelSuffix}: ${dedupResult.summary} | ${withinResult.summary}`)

        // Marked exercises in working slots: a stray one is left, more than one in ten goes back.
        const workingSlotMisses = findWorkingSlotMisses(passAssignment.assignments, weekScope, prepOnly)
        const tooManyMisses = shouldRetryForMisses(workingSlotMisses.length, countNonPrepSlots(weekScope))
        console.log(
          `[week-orchestrator] Working slots${labelSuffix}: ${workingSlotMisses.length} of ${countNonPrepSlots(weekScope)} hold a prep-only exercise` +
            (workingSlotMisses.length > 0 ? ` (${workingSlotMisses.map((m) => m.exercise_name).join("; ")})` : ""),
        )

        if (dedupResult.pass && withinResult.pass && unassigned.length === 0 && !tooManyMisses) break

        // If checks still fail but no retries left, accept the most complete result
        if (attempt === MAX_RETRIES) {
          console.warn(
            `[week-orchestrator] Selector checks still failing after ${MAX_RETRIES + 1} attempts${labelSuffix} — accepting the most complete attempt (empty slots: ${findUnassignedSlots(bestAssignment.assignments, weekScope).length}, within-week: ${withinResult.issues.length}, cross-week errors: ${dedupResult.issues.filter((i) => i.severity === "error").length})`,
          )
          break
        }

        console.log(
          `[week-orchestrator] ${unassigned.length > 0 ? "Empty slots" : !dedupResult.pass || !withinResult.pass ? "Dedup failed" : "Prep-only exercises in working slots"}${labelSuffix}, retrying...`,
        )
      } catch (agentError) {
        // An abort is terminal — swallowing it here would start another attempt
        // with no time left, which is how runs used to overrun the platform kill.
        if (isAbortError(agentError)) throw agentError
        console.error(
          `[week-orchestrator] Selector${labelSuffix} attempt ${attempt + 1} error:`,
          agentError instanceof Error ? agentError.message : agentError,
        )
        if (attempt === MAX_RETRIES) {
          throw new Error(
            `Exercise selection failed after ${MAX_RETRIES + 1} attempts: ${agentError instanceof Error ? agentError.message : "Unknown error"}`,
          )
        }
      }
    }
    if (!bestAssignment) {
      throw new Error("Failed to generate exercise assignments")
    }
    if (coachMarks.size > 0) {
      const marked = markedPicks(
        bestAssignment.assignments,
        coachMarks,
        new Map(weekScope.days.flatMap((d) => d.slots.map((slot) => [slot.slot_id, slot.role] as const))),
      )
      console.log(
        `[week-orchestrator] Lessons: ${marked.avoid.length} avoid-marked and ${marked.prefer.length} prefer-marked exercises picked`,
      )
    }
    return bestAssignment
  }

  const selectionWeek = skeleton.weeks[0]
  if (selectionWeek && shouldChunkSelector(totalSlots, selectionWeek.days.length, isSingleDay)) {
    // Per-day chunks: each call is small enough to finish fast, and earlier
    // days' picks ride into later chunks so cross-day variety survives the
    // split. The whole-week post-hoc dedup below still runs on the merge.
    console.log(
      `[week-orchestrator] ${totalSlots} slots > ${SELECTOR_CHUNK_THRESHOLD} — chunking the selector across ${selectionWeek.days.length} days`,
    )
    const nameById = new Map(filtered.map((e) => [e.id, e.name] as const))
    const days = selectionWeek.days
    const picked: PickedExercise[] = []
    const chunkByDay = new Array<ExerciseAssignment>(days.length)

    // Days after the first run concurrently. They are independent model calls —
    // the only thing the sequential version gave them was each other's picks in
    // the AVOID list, and within-week duplicates are already verified after the
    // merge and repaired by dedupAssignmentsInPlace. Trading that hint for a
    // ~3x shorter wall-clock is what keeps a 5-6 day week inside its budget.
    const concurrency = Math.max(
      1,
      await getSetting<number>("ai_day_selection_concurrency", DEFAULT_DAY_CONCURRENCY),
    )
    const batches = planDayBatches(days.length, concurrency)
    console.log(
      `[week-orchestrator] Selecting ${days.length} days in ${batches.length} round(s) (concurrency ${concurrency})`,
    )

    for (const batch of batches) {
      const labels = batch.map((i) => `${dayLabel(days[i].day_of_week)} (day ${i + 1} of ${days.length})`)
      await updateJobProgress(
        "selecting_exercises",
        4,
        batch.length === 1
          ? `Selecting exercises — ${labels[0]}, ${days[batch[0]].slots.length} slots`
          : `Selecting exercises — ${labels.length} days at once (${labels.map((l) => l.split(" (")[0]).join(", ")})`,
      )

      // Snapshot the AVOID list once per round: every day in a round starts
      // from the same known picks, and none can see its own round-mates.
      const alreadySection = buildAlreadySelectedSection(picked)
      const results = await Promise.all(
        batch.map((dayIndex, k) => {
          const scoped = dayScopedSkeleton(skeleton, days[dayIndex])
          return runSelectorPass(scoped, scoped.weeks[0], alreadySection, labels[k])
        }),
      )

      batch.forEach((dayIndex, k) => {
        chunkByDay[dayIndex] = results[k]
        for (const a of results[k].assignments) {
          picked.push({
            exercise_id: a.exercise_id,
            exercise_name: nameById.get(a.exercise_id) ?? null,
            day_of_week: days[dayIndex].day_of_week,
          })
        }
      })
    }

    assignment = mergeAssignments(chunkByDay)
  } else {
    assignment = await runSelectorPass(skeleton, skeleton.weeks[0], "", "")
  }

  if (!assignment) {
    throw new Error("Failed to generate exercise assignments")
  }

  if (dueStaples.length > 0) {
    const staplesResult = placeStaples(assignment.assignments, skeleton.weeks[0], dueStaples, candidatesAfterExclusions)
    console.log(
      `[week-orchestrator] Week ${newWeekNumber} staples: ${dueStaples.length} due, ${staplesResult.placed.length} placed by code` +
        (staplesResult.unplaced.length ? `, NOT placed: ${staplesResult.unplaced.join(", ")}` : ""),
    )
  }

  // ── Step 3.5: Last-resort within-week deduplication ────────────────────
  // The retry loop fixes most duplicates, but when retries are exhausted the
  // loop falls back to "accept with warning". Enforce the invariant
  // programmatically so the same exercise_id never repeats within the week —
  // neither twice on one day nor across two days (warm-up / cool-down excepted).
  // The swapper CHOOSES replacement exercises, so it needs the restricted set —
  // otherwise a dedup swap can put equipment back into a bodyweight week.
  const dedupSwap = dedupAssignmentsInPlace(assignment.assignments, skeleton.weeks[0], filtered, {
    equipment: effectiveEquipment,
    difficulty: clientDifficultyLevel,
  })
  if (dedupSwap.swapped_count > 0 || dedupSwap.unresolved.length > 0) {
    console.log(
      `[week-orchestrator] Post-hoc dedup: ${dedupSwap.summary}` +
        (dedupSwap.swaps.length > 0
          ? `\n  swaps: ${dedupSwap.swaps
              .map((s) => `${s.from_exercise_name} → ${s.to_exercise_name} (day ${s.day_of_week})`)
              .join("; ")}`
          : "") +
        (dedupSwap.unresolved.length > 0
          ? `\n  unresolved: ${dedupSwap.unresolved.map((u) => `${u.exercise_name} (day ${u.day_of_week})`).join("; ")}`
          : ""),
    )
  }

  // A duplicate the swapper could NOT resolve is the one that reaches the client.
  // Name the exercise and the day so the coach can fix it in one click, instead
  // of discovering it while reading the finished week.
  if (dedupSwap.unresolved.length > 0) {
    const byName = new Map<string, number[]>()
    for (const u of dedupSwap.unresolved) {
      byName.set(u.exercise_name, [...(byName.get(u.exercise_name) ?? []), u.day_of_week])
    }
    const detail = [...byName.entries()]
      .map(([name, days]) => `${name} (${days.map((d) => dayLabel(d)).join(", ")})`)
      .join("; ")
    warnings.push(
      `${dedupSwap.unresolved.length} slot(s) repeat an exercise — no unused alternative was available: ${detail}.`,
    )
  }

  // Equipment the finished week assumes but the client does not have. Checked
  // against the FULL library and AFTER the post-hoc dedup swaps, because a swap
  // can introduce an exercise the candidate filter never vetted. On this path
  // there is no validateProgram pass, so this is the only thing standing between
  // a wrong week and the client's phone.
  // Quality checks the structural verifiers cannot see. The dedup verifier
  // compares exercise IDs, so it reports 0% while a session prescribes three
  // hip-bridge variants; and nothing at all looked at whether a HOLD was given
  // a rep count. Both were found by reading two models' real output on
  // 2026-09-21 — the counters said "0 warnings" for every one of them.
  {
    // NOT named dayLabel — that is an imported helper mapping 1..7 to a
    // weekday name, and shadowing it here would break the callers below.
    const scopeLabel = isSingleDay && targetDayName ? targetDayName : `Week ${newWeekNumber}`

    warnings.push(...buildHallucinatedIdWarning(hallucinatedIdCount, scopeLabel))

    if (preferredIds && poolIds) {
      warnings.push(
        ...buildPreferredPoolWarnings({
          poolIds,
          offeredIds: new Set(filtered.map((e) => e.id)),
          usedIds: new Set(assignment.assignments.map((a) => a.exercise_id)),
          excludedIds: excludeIds,
          nameById: new Map(fullLibrary.map((e) => [e.id, e.name])),
          scopeLabel,
        }),
      )
    }

    // Slots still empty after every retry. Before 2026-09-30 this saved a
    // 1-of-12 day with no warning at all.
    const stillEmpty = findUnassignedSlots(assignment.assignments, skeleton.weeks[0])
    warnings.push(...buildUnfilledSlotsWarning(stillEmpty, totalSlots, scopeLabel))

    const repsBySlotId = new Map<string, string | null | undefined>()
    const dayBySlotId = new Map<string, number>()
    for (const week of skeleton.weeks) {
      for (const day of week.days) {
        for (const slot of day.slots) {
          repsBySlotId.set(slot.slot_id, slot.reps)
          dayBySlotId.set(slot.slot_id, day.day_of_week)
        }
      }
    }
    const isoIssues = findIsometricRepsIssues(assignment.assignments, allExercises, repsBySlotId)
    if (isoIssues.length > 0) {
      console.warn(
        `[week-orchestrator] ${isoIssues.length} isometric(s) prescribed with reps: ` +
          isoIssues.map((i) => `${i.exercise_name}="${i.reps}"`).join("; "),
      )
      warnings.push(
        ...buildIsometricWarning(isoIssues, (slotId) => {
          const d = dayBySlotId.get(slotId)
          return d == null ? null : dayLabel(d)
        }),
      )
    }

    // Grouped PER DAY: the same movement on two different days is variety, not
    // repetition. Only a single session training one pattern repeatedly is.
    const nameById = new Map(allExercises.map((e) => [e.id, e.name]))
    const slotDay = new Map<string, number>()
    for (const week of skeleton.weeks) {
      for (const day of week.days) {
        for (const slot of day.slots) slotDay.set(slot.slot_id, day.day_of_week)
      }
    }
    const namesByDay = new Map<number, string[]>()
    for (const a of assignment.assignments) {
      const d = slotDay.get(a.slot_id)
      const name = nameById.get(a.exercise_id)
      if (d === undefined || !name) continue
      namesByDay.set(d, [...(namesByDay.get(d) ?? []), name])
    }
    for (const [day, names] of namesByDay) {
      const families = findRepeatedMovementFamilies(names)
      if (families.length === 0) continue
      console.warn(
        `[week-orchestrator] ${dayLabel(day)} repeats movement families: ` +
          families.map((f) => f.exercise_names.join("+")).join("; "),
      )
      warnings.push(...buildMovementFamilyWarning(dayLabel(day), families))
    }
  }

  {
    const violations = findEquipmentViolations(assignment.assignments, allExercises, effectiveEquipment)
    if (violations.length > 0) {
      console.warn(
        `[week-orchestrator] ${violations.length} equipment violation(s): ` +
          violations.map((v) => `${v.exercise_name} needs ${v.missing.join("+")}`).join("; "),
      )
      warnings.push(...buildEquipmentWarnings(violations, effectiveEquipment, resolvedEquipment.source))
    }
  }

  // Graded AFTER the post-hoc dedup: a swap can put a different exercise in the slot.
  const slotFit = gradeFits(skeleton.weeks, assignment.assignments, allExercises)
  if (slotFit.length > 0) {
    console.log(
      `[week-orchestrator] ${slotFit.length} poor fit(s): ` +
        slotFit.map((f) => `${f.exercise_name} in ${f.slot_pattern} (${f.reason})`).join("; "),
    )
  }

  // What the instruction checker reads: the coach's ORIGINAL words (never the
  // rewrite or any rebuild feedback), the finished day/week, and the pool and
  // named-exercise facts the pipeline already resolved.
  const checkInput: CheckInput = {
    scope: isSingleDay ? "day" : "week",
    instructions: request.admin_instructions?.trim() || null,
    rows: buildCheckRows(skeleton.weeks, assignment.assignments, allExercises),
    pool: poolIds?.length ? { ids: poolIds, mode: poolMode, offeredIds: filtered.map((e) => e.id) } : null,
    namedMatches: coachNamed,
    libraryGaps: coachLibraryGaps(intentResolution.unmatched, request.admin_instructions),
    bannedIds: [...intentResolution.bannedIds],
    nameById: Object.fromEntries(fullLibrary.map((e) => [e.id, e.name])),
  }

  // Not run here: the caller saves exactly one attempt, after the compliance
  // check has chosen it. Until then nothing is written, so a rebuild of a single
  // day still finds that day empty.
  const save = async (check: InstructionCheck | null): Promise<WeekGenerationResult> => {
    // ── Step 4: Save to database ───────────────────────────────────────────

    await updateJobProgress(
      "saving_week",
      5,
      isSingleDay
        ? `Saving ${assignment.assignments.length} exercises for ${targetDayName}`
        : `Saving ${assignment.assignments.length} exercises for Week ${newWeekNumber}`,
    )

    const { slotLookup, slotDetailsLookup } = buildSlotLookups(skeleton.weeks)
    // Notes narrating pipeline internals are stripped before they reach the client
    // and reported to the coach instead — they explain WHY a week came out the way
    // it did, which is exactly the signal that used to be missing.
    const strippedNotes: string[] = []
    const cleanedNotes: string[] = []
    const exerciseRows = buildExerciseRows(
      assignment.assignments,
      slotLookup,
      slotDetailsLookup,
      request.program_id,
      (_slotId, sentences) => strippedNotes.push(...sentences),
      {
        nameById: new Map(allExercises.map((e) => [e.id, e.name])),
        athleteSport: athlete.sport,
        onCleanedNote: (_slotId, sentences) => cleanedNotes.push(...sentences),
      },
    )
    if (cleanedNotes.length > 0) {
      console.log(
        `[week-orchestrator] note-guard removed ${cleanedNotes.length} sentence(s): ${cleanedNotes.join(" | ")}`,
      )
    }
    if (strippedNotes.length > 0) {
      console.log(
        `[week-orchestrator] Stripped ${strippedNotes.length} pipeline-internals sentence(s) from client notes`,
      )
      warnings.push(
        `The AI explained its own constraints in ${strippedNotes.length} coaching note(s). ` +
          `Removed before the client sees them: ${strippedNotes.map((s) => `“${s}”`).join(" ")}`,
      )
    }

    // The start check is minutes old by now. Not atomic (no lock or constraint
    // underneath), but it closes the window from minutes to one round trip.
    if (mustBeEmpty) {
      const conflict = targetConflict(await getProgramExercises(request.program_id), newWeekNumber, targetDay, {
        atSave: true,
      })
      if (conflict) throw new Error(conflict)
    }

    await bulkAddExercisesToProgram(exerciseRows)

    // Fire-and-forget usage recording — never blocks response
    if (request.client_id !== undefined) {
      const usageRows = assignment.assignments
        .map((a) => {
          const loc = slotLookup.get(a.slot_id)
          if (!loc) return null
          return {
            exercise_id: a.exercise_id,
            week_number: loc.week_number,
            day_number: loc.day_of_week,
          }
        })
        .filter((r): r is { exercise_id: string; week_number: number; day_number: number } => r !== null)
      recordUsageFromFn({
        coach_id: requestedBy,
        client_id: request.client_id ?? null,
        program_id: request.program_id,
        rows: usageRows,
      }).catch((e) =>
        console.warn("[week-orchestrator] recordUsage failed (non-blocking):", e instanceof Error ? e.message : e),
      )
    }

    // Stamp log quality into ai_generation_params for coach visibility — non-blocking
    try {
      const supabase = getSupabase()
      const { data: existing } = await supabase
        .from("programs")
        .select("ai_generation_params")
        .eq("id", request.program_id)
        .single()
      const params = (existing?.ai_generation_params as Record<string, unknown>) ?? {}
      const log_quality_history = Array.isArray(params.log_quality_history)
        ? (params.log_quality_history as Array<unknown>)
        : []
      log_quality_history.push({
        week_number: newWeekNumber,
        quality: logQuality.quality,
        sample_size: logQuality.sample_size,
        autoregulated: !lowQuality,
        generated_at: new Date().toISOString(),
      })
      await supabase
        .from("programs")
        .update({ ai_generation_params: { ...params, log_quality_history } })
        .eq("id", request.program_id)
    } catch (e) {
      console.warn("[week-orchestrator] log_quality stamp failed (non-blocking):", e instanceof Error ? e.message : e)
    }

    // Only bump duration_weeks and total_weeks when appending a new week (not filling a blank or single day)
    if (!isFillingBlank && !isSingleDay) {
      await updateProgramDuration(request.program_id, newWeekNumber)
      if (request.assignment_id) {
        await updateAssignmentTotalWeeks(request.assignment_id, newWeekNumber)
      }
    }

    tokenUsage.total = tokenUsage.architect + tokenUsage.selector
    const durationMs = Date.now() - startTime

    console.log(
      `[week-orchestrator] Week ${newWeekNumber} generated: ${assignment.assignments.length} exercises in ${durationMs}ms`,
    )

    const cacheHitRate =
      tokenUsage.cache_read + tokenUsage.cache_creation > 0
        ? tokenUsage.cache_read / (tokenUsage.cache_read + tokenUsage.cache_creation)
        : 0
    console.log(
      `[week-orchestrator] Cache stats — writes: ${tokenUsage.cache_creation}, reads: ${tokenUsage.cache_read}, hit rate: ${(cacheHitRate * 100).toFixed(1)}%`,
    )

    if (check) warnings.push(...buildInstructionCheckWarning(check))

    if (warnings.length > 0) {
      console.warn(`[week-orchestrator] ${warnings.length} coach-facing warning(s):\n  - ${warnings.join("\n  - ")}`)
    }

    return {
      new_week_number: newWeekNumber,
      exercises_added: assignment.assignments.length,
      token_usage: tokenUsage,
      duration_ms: durationMs,
      warnings,
      instructions_used: instructionsUsed,
      instruction_check: check,
      slot_fit: slotFit,
    }
  }

  // Same shape as the cancellation exits above: nothing saved.
  const cancelled = (): WeekGenerationResult => ({
    new_week_number: newWeekNumber,
    exercises_added: 0,
    token_usage: tokenUsage,
    duration_ms: Date.now() - startTime,
    warnings: [],
    instructions_used: instructionsUsed,
    instruction_check: null,
  })

  return { durationMs: Date.now() - startTime, save, cancelled, checkInput, earlyResult: null }
}
