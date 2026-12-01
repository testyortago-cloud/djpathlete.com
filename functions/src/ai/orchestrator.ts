import type {
  AgentCallResult,
  ExerciseSlot,
  ProfileAnalysis,
  ProgramSkeleton,
  ExerciseAssignment,
  ValidationResult,
  OrchestrationResult,
  CompressedExercise,
  ProgramCategory,
  ProgramDifficulty,
} from "./types.js"
import {
  callAgent,
  MODEL_HAIKU,
  MODEL_SONNET,
  MODEL_PROGRAM_ARCHITECT,
  MODEL_EXERCISE_SELECTOR,
  PROGRAM_AGENT_EFFORT,
} from "./anthropic.js"
import { scoreAndFilterExercises, semanticFilterExercises, filterByInjuredJoints } from "./exercise-filter.js"
import { estimateTokens } from "./token-utils.js"
import {
  profileAnalysisSchema,
  programSkeletonSchema,
  exerciseAssignmentSchema,
  validateSkeletonAgainstAnalysis,
  validateAssignmentAgainstCeiling,
  repairSkeletonTechniques,
} from "./schemas.js"
import { buildProfileContext, buildAthleteContext, normalizeSport } from "./athlete-context.js"
import { muscleVocabulary, normalizeSkeletonInPlace, stripUnrequestedIntensity } from "./slot-normalize.js"
import { PROFILE_ANALYZER_PROMPT, PROGRAM_ARCHITECT_PROMPT, EXERCISE_SELECTOR_PROMPT } from "./prompts.js"
import { validateProgram } from "./validate.js"
import {
  filterByDifficultyScore,
  filterByDifficultyLevel,
  filterByProgressionPhase,
  filterByAvailableEquipment,
} from "./exercise-context.js"
import { getCoachRecentUsageFromFn, getClientRecentUsageFromFn, recordUsageFromFn, getClientFavoriteExerciseIds } from "./usage-history.js"
import { placeStaples, stapleNote, staplesDueInWeek, withoutStaples, type Staple } from "./staples.js"
import { getCoachPolicyFromFn, formatCoachPolicyAsInstructions } from "./coach-policy.js"
import { getPreviousProgramFromFn, formatPreviousProgram } from "./previous-program.js"
import {
  coachMarksFor,
  markedPicks,
  formatLessonsNote,
  getCoachEditRowsFromFn,
  learningFrom,
} from "./edit-learning.js"
import type { LessonEdit } from "./edit-lessons.js"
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
import { getBlockedExerciseIdsFromFn } from "../lib/exercise-blocks.js"
import { extractInstructionIntent, resolveIntentToExerciseIds } from "./instruction-intent.js"
import { getExercisesForAI } from "./program-chat-tools.js"
import {
  buildPriorWeekContext,
  dedupAssignmentsInPlace,
  verifyWeekDiversity,
  verifyWithinWeekDuplicates,
  analyzeFullProgramRepetition,
  extractWeekSkeleton,
  type WeekAssignment,
} from "./dedup-verify.js"
import { retrieveSimilarContext, formatRagContext, buildRagAugmentedPrompt, embedConversationMessage } from "./rag.js"
import { isAbortError, type Deadline } from "../lib/deadline.js"
import {
  buildWeekContinuationInput,
  canFitAnotherWeek,
  type ContinuationMeta,
} from "./generation-continuation.js"
import { getSupabase } from "../lib/supabase.js"
import { getSetting } from "../lib/system-settings.js"
import {
  getClientProfile,
  getClientName,
  bulkAddExercisesToProgram as sharedBulkAdd,
  extractInjuredJoints,
  buildCoachInstructionsSection,
  applyPoolFilter,
  buildPoolNote,
  createJobProgressUpdater,
  createCancellationChecker,
  buildSlotLookups,
  buildExerciseRows,
  dedupeSkeletonDaysInPlace,
  remapUncoveredSlotPatterns,
  planExclusions,
  buildPoolPatternSection,
  resolveEffectiveEquipment,
  analyzerEquipmentLine,
  libraryEquipmentOf,
  withPreferredPool,
} from "./shared-helpers.js"

const MAX_RETRIES = 2

// ─── Types ──────────────────────────────────────────────────────────────────

export interface AssessmentContext {
  assessmentResultId: string
  computedLevels: { overall: string; squat: string; push: string; pull: string; hinge: string }
  maxDifficultyScore: number
  generationTrigger: "initial_assessment" | "reassessment"
}

export interface AiGenerationRequest {
  client_id?: string | null
  goals: string[]
  duration_weeks: number
  sessions_per_week: number
  session_minutes?: number
  split_type?: string
  periodization?: string
  tier?: string
  additional_instructions?: string
  equipment_override?: string[]
  pool_exercise_ids?: string[]
  /** How the Exercise Pool is enforced: "preferred" (bias, default) or "strict" (hard restrict) */
  pool_mode?: "preferred" | "strict"
  /** Pool exercises that come back on a schedule (see ./staples.ts). */
  staple_exercises?: Staple[]
  ignore_profile?: boolean
  is_public?: boolean
  price_cents?: number
  /** The client's own quiz result as a prompt section. Set only by the generate route, never the browser. */
  self_assessment?: string
}

// ─── Helpers ────────────────────────────────────────────────────────────────

function deriveProgramCategory(goals: string[]): ProgramCategory {
  const goalSet = new Set(goals.map((g) => g.toLowerCase()))
  if (goalSet.has("muscle_gain") && goalSet.has("endurance")) return "hybrid"
  if (goalSet.has("muscle_gain") || goalSet.has("weight_loss")) return "strength"
  if (goalSet.has("endurance")) return "conditioning"
  if (goalSet.has("sport_specific")) return "sport_specific"
  if (goalSet.has("flexibility")) return "recovery"
  if (goalSet.has("general_health")) return "hybrid"
  return "strength"
}

function mapDifficulty(experienceLevel: string | null): ProgramDifficulty {
  switch (experienceLevel) {
    case "beginner":
      return "beginner"
    case "intermediate":
      return "intermediate"
    case "advanced":
      return "advanced"
    case "elite":
      return "elite"
    default:
      return "beginner"
  }
}

// ─── Supabase helpers (orchestrator-specific) ──────────────────────────────

// Re-export shared helpers under local names for backward compat
const getProfileByUserId = getClientProfile
const bulkAddExercisesToProgram = sharedBulkAdd

async function getUserById(userId: string) {
  const supabase = getSupabase()
  const { data } = await supabase.from("users").select("*").eq("id", userId).single()
  if (!data) throw new Error("User not found")
  return data
}

async function createProgram(params: Record<string, unknown>) {
  const supabase = getSupabase()
  const { data, error } = await supabase.from("programs").insert(params).select().single()
  if (error) throw new Error(`Failed to create program: ${error.message}`)
  return data
}

async function createGenerationLog(params: Record<string, unknown>) {
  const supabase = getSupabase()
  const { data, error } = await supabase.from("ai_generation_log").insert(params).select().single()
  if (error) throw new Error(`Failed to create generation log: ${error.message}`)
  return data
}

async function updateProgram(id: string, updates: Record<string, unknown>) {
  const supabase = getSupabase()
  const { error } = await supabase.from("programs").update(updates).eq("id", id)
  if (error) throw new Error(`Failed to update program: ${error.message}`)
}

async function updateGenerationLog(id: string, updates: Record<string, unknown>) {
  const supabase = getSupabase()
  await supabase.from("ai_generation_log").update(updates).eq("id", id)
}

/**
 * Queues the first link of the continuation chain — the next unbuilt week.
 * Never throws: the weeks already generated are saved either way, and losing
 * the follow-up job must degrade to "coach finishes it by hand", not to
 * "the whole run reports failure".
 */
async function enqueueWeekContinuation(
  seed: Parameters<typeof buildWeekContinuationInput>[0],
  targetWeek: number,
  continuation: ContinuationMeta,
  requestedBy: string,
  userId: string | null,
  parentJobId: string | null,
): Promise<string | null> {
  try {
    const { getFirestore, FieldValue } = await import("firebase-admin/firestore")
    const db = getFirestore()
    const jobRef = db.collection("ai_jobs").doc()
    await jobRef.set({
      type: "week_generation",
      status: "pending",
      // Continuation weeks take the same Cloud Tasks path as the week a coach
      // asks for by hand. Without this they would fall to the Firestore trigger
      // and its 540s cap — so week 1 of a program would get 25 minutes and
      // weeks 2..N would get 7.5, which is exactly the kind of difference
      // nobody notices until a deep week times out on its own.
      dispatch: "task",
      input: buildWeekContinuationInput(seed, targetWeek, continuation, requestedBy),
      result: null,
      error: null,
      userId,
      parentJobId,
      createdAt: FieldValue.serverTimestamp(),
      updatedAt: FieldValue.serverTimestamp(),
    })

    try {
      const { getFunctions } = await import("firebase-admin/functions")
      const { DISPATCH_DEADLINE_SECONDS } = await import("../lib/generation-budget.js")
      await getFunctions()
        .taskQueue<{ jobId: string }>("weekGenerationTask")
        .enqueue({ jobId: jobRef.id }, { dispatchDeadlineSeconds: DISPATCH_DEADLINE_SECONDS })
    } catch (enqueueError) {
      // The doc is already written and marked dispatch:"task", so the Firestore
      // trigger will not touch it and nothing else will either. Leaving it
      // "pending" is worse than deleting the whole idea of this week:
      // findInFlightWeekGeneration counts pending as IN FLIGHT, so a stranded
      // doc would tell the coach a generation is already running and refuse to
      // let them start one by hand — the one recovery this function's contract
      // promises. Mark it failed so it stops looking live.
      const detail = enqueueError instanceof Error ? enqueueError.message : String(enqueueError)
      console.error(`[orchestrator:sync] Continuation enqueue failed for ${jobRef.id}:`, detail)
      await jobRef
        .update({
          status: "failed",
          error: `Could not queue continuation week ${targetWeek}: ${detail}`,
          updatedAt: FieldValue.serverTimestamp(),
        })
        .catch(() => {})
      return null
    }

    console.log(
      `[orchestrator:sync] Queued continuation week ${targetWeek}/${continuation.final_week} as job ${jobRef.id}`,
    )
    return jobRef.id
  } catch (e) {
    console.error(
      "[orchestrator:sync] Failed to queue continuation job:",
      e instanceof Error ? e.message : e,
    )
    return null
  }
}

async function saveConversationBatch(messages: Array<Record<string, unknown>>) {
  const supabase = getSupabase()
  const cleaned = messages.map((m) => {
    const { embedding: _e, ...rest } = m as Record<string, unknown>
    return rest
  })
  const { data, error } = await supabase.from("ai_conversation_history").insert(cleaned).select()
  if (error) throw new Error(`Failed to save conversation: ${error.message}`)
  return data ?? []
}

// ─── Full Synchronous Pipeline ──────────────────────────────────────────────

export type PipelineProgressCallback = (step: string, current: number, total: number, detail?: string) => Promise<void>

export async function generateProgramSync(
  request: AiGenerationRequest,
  requestedBy: string,
  assessmentContext?: AssessmentContext,
  existingLogId?: string,
  firebaseJobId?: string,
  onProgress?: PipelineProgressCallback,
  /**
   * Optional wall-clock budget. When supplied, every model call is abortable,
   * each expensive stage is gated on the time left, and a run that cannot build
   * every week stops cleanly and hands the rest to a continuation chain rather
   * than being hard-killed with all its work discarded (see lib/deadline.ts and
   * ai/generation-continuation.ts).
   */
  deadline?: Deadline,
  /** Address for the single "your program is ready" email at the end of a chain. */
  notifyEmail?: string | null,
): Promise<OrchestrationResult> {
  console.log("[orchestrator:sync] Starting generateProgramSync", {
    client_id: request.client_id ?? "none",
    goals: request.goals,
    duration_weeks: request.duration_weeks,
    sessions_per_week: request.sessions_per_week,
    existingLogId: existingLogId ?? "none",
    firebaseJobId: firebaseJobId ?? "none",
  })

  const updateJobProgress = createJobProgressUpdater(firebaseJobId, 7)
  const checkCancelled = createCancellationChecker(firebaseJobId)

  const startTime = Date.now()
  const tokenUsage = {
    agent1: 0,
    agent2: 0,
    agent3: 0,
    agent4: 0,
    total: 0,
    cache_creation: 0,
    cache_read: 0,
  }
  let retries = 0

  // Use existing log created by the API route, or create a new one (e.g. assessment trigger)
  let log: { id: string }
  if (existingLogId) {
    await updateGenerationLog(existingLogId, {
      status: "generating",
      current_step: 0,
      ...(assessmentContext
        ? {
            generation_trigger: assessmentContext.generationTrigger,
            assessment_result_id: assessmentContext.assessmentResultId,
          }
        : {}),
    })
    log = { id: existingLogId }
    console.log("[orchestrator:sync] Using existing generation log:", log.id)
  } else {
    // Try with client_id first; if FK fails, retry with null
    const logParams = {
      program_id: null,
      client_id: request.client_id ?? null,
      requested_by: requestedBy,
      status: "generating",
      input_params: request,
      output_summary: null,
      error_message: null,
      model_used: "haiku+sonnet-mixed",
      tokens_used: null,
      duration_ms: null,
      completed_at: null,
      current_step: 0,
      total_steps: 3,
      ...(assessmentContext
        ? {
            generation_trigger: assessmentContext.generationTrigger,
            assessment_result_id: assessmentContext.assessmentResultId,
          }
        : {}),
    }
    try {
      log = await createGenerationLog(logParams)
    } catch (e) {
      const msg = e instanceof Error ? e.message : ""
      if (msg.includes("foreign key") || msg.includes("invalid input syntax")) {
        console.warn("[orchestrator:sync] client_id FK failed, retrying with null:", msg)
        log = await createGenerationLog({ ...logParams, client_id: null })
      } else {
        throw e
      }
    }
    console.log("[orchestrator:sync] Generation log created:", log.id)
  }

  try {
    // Fetch client profile (skip if coach toggled "ignore profile")
    let profile: Awaited<ReturnType<typeof getProfileByUserId>> = null
    let clientName = "General Client"
    if (request.client_id) {
      if (!request.ignore_profile) {
        profile = await getProfileByUserId(request.client_id)
      }
      try {
        const user = await getUserById(request.client_id)
        clientName = `${user.first_name} ${user.last_name}`.trim()
      } catch {
        clientName = "Client"
      }
    }

    const profileContext =
      buildProfileContext(profile) ??
      (request.ignore_profile
        ? JSON.stringify({
            note: "Coach has opted to ignore the client profile. Rely entirely on the training request parameters and coach instructions below. Do NOT assume any client-specific constraints — treat this as a coach-directed program.",
          })
        : JSON.stringify({ note: "No profile found — use defaults for a general fitness client." }))

    const assessmentSection = assessmentContext
      ? `\n\n## Client Assessment Results
Overall Level: ${assessmentContext.computedLevels.overall}
Squat Pattern: ${assessmentContext.computedLevels.squat}
Push Pattern: ${assessmentContext.computedLevels.push}
Pull Pattern: ${assessmentContext.computedLevels.pull}
Hinge Pattern: ${assessmentContext.computedLevels.hinge}
Maximum Exercise Difficulty: ${assessmentContext.maxDifficultyScore}/10

IMPORTANT: Only select exercises with difficulty_score <= ${assessmentContext.maxDifficultyScore}.`
      : ""

    // The client's last block, so this one follows on from it. Skipped with "ignore profile", which means
    // "assume nothing about this client". Its own section, never part of the coach instructions.
    const previousProgram =
      request.client_id && !request.ignore_profile
        ? await getPreviousProgramFromFn(request.client_id).catch((e) => {
            console.warn("[orchestrator:sync] previous program fetch failed:", e instanceof Error ? e.message : e)
            return null
          })
        : null
    const previousProgramSection = previousProgram ? formatPreviousProgram(previousProgram) : ""
    if (previousProgram) console.log(`[orchestrator:sync] Follows on from "${previousProgram.name}"`)

    // The client's own quiz result, built by the generate route (lib/quizzes/client-result.ts, which this
    // runtime cannot import). Same placement and the same "ignore profile" rule as the section above.
    const selfAssessmentSection =
      request.self_assessment && !request.ignore_profile ? request.self_assessment : ""
    if (selfAssessmentSection) console.log("[orchestrator:sync] Uses the client's self-assessment")

    // Fetch coach AI policy — injected into Agent 1 instructions as studio-wide overrides
    const coachPolicy = await getCoachPolicyFromFn(requestedBy)
    const policyInstructions = formatCoachPolicyAsInstructions(coachPolicy)
    const combinedInstructions = [request.additional_instructions, policyInstructions].filter(Boolean).join("\n\n")
    const coachInstructionsSection = buildCoachInstructionsSection(combinedInstructions)

    const agent1UserMessage = `Client Profile:\n${profileContext}\n\nTraining Request:\n- Goals: ${request.goals.join(", ")}\n- Duration: ${request.duration_weeks} weeks\n- Sessions per week: ${request.sessions_per_week}\n- Session length: ${request.session_minutes ?? 60} minutes\n${request.split_type ? `- Requested split type: ${request.split_type}` : ""}\n${request.periodization ? `- Requested periodization: ${request.periodization}` : ""}\n${analyzerEquipmentLine({ override: request.equipment_override, profileEquipment: profile ? (profile.available_equipment ?? []) : null, defaultEquipment: coachPolicy?.default_equipment })}${coachInstructionsSection}${assessmentSection}${previousProgramSection}${selfAssessmentSection}`

    // RAG
    const ragQuery = `${request.goals.join(", ")} ${request.duration_weeks}wk ${request.sessions_per_week}x/wk ${profile?.experience_level ?? "beginner"}`
    const ragResults = await retrieveSimilarContext(ragQuery, "program_generation", { threshold: 0.5, limit: 2 }).catch(
      () => [],
    )
    const ragContext = formatRagContext(ragResults)
    const augmentedAgent1Prompt = ragContext
      ? buildRagAugmentedPrompt(PROFILE_ANALYZER_PROMPT, ragContext)
      : PROFILE_ANALYZER_PROMPT

    // Agent 1 + exercise fetch in parallel
    await updateJobProgress("analyzing_profile", 1, "Analyzing client profile & fetching exercises")
    await onProgress?.("Analyzing client profile", 1, 5)
    console.log("[orchestrator:sync] Running Agent 1 + exercise fetch...")
    const favoritesEnabled = await getSetting<boolean>("exercise_favorites_ai_enabled", true)
    const learnFromEdits = await getSetting<boolean>("ai_learn_from_edits_enabled", true)
    deadline?.assertLive("profile analyzer")
    const [agent1Result, allExercises, coachUsage, clientUsage, favoriteIds, instructionIntent, blockedIds, editRows] =
      await Promise.all([
      callAgent<ProfileAnalysis>(augmentedAgent1Prompt, agent1UserMessage, profileAnalysisSchema, {
        model: MODEL_SONNET,
        cacheSystemPrompt: true,
        signal: deadline?.signal,
      }),
      getExercisesForAI(),
      getCoachRecentUsageFromFn(requestedBy, 60).catch((e) => {
        console.warn("[orchestrator:sync] coach usage fetch failed:", e instanceof Error ? e.message : e)
        return new Map<string, number>()
      }),
      request.client_id
        ? getClientRecentUsageFromFn(request.client_id, 90).catch((e) => {
            console.warn("[orchestrator:sync] client usage fetch failed:", e instanceof Error ? e.message : e)
            return new Map<string, number>()
          })
        : Promise.resolve(new Map<string, number>()),
      favoritesEnabled && request.client_id
        ? getClientFavoriteExerciseIds(request.client_id).catch(() => new Set<string>())
        : Promise.resolve(new Set<string>()),
      // Runs in parallel with Agent 1, so it costs no extra wall-clock.
      extractInstructionIntent(combinedInstructions),
      getBlockedExerciseIdsFromFn(requestedBy, request.client_id ?? null).catch((e) => {
        console.warn("[orchestrator:sync] blocklist fetch failed:", e instanceof Error ? e.message : e)
        return new Set<string>()
      }),
      learnFromEdits
        ? getCoachEditRowsFromFn(requestedBy).catch((e) => {
            console.warn("[orchestrator:sync] edit-learning fetch failed:", e instanceof Error ? e.message : e)
            return [] as LessonEdit[]
          })
        : Promise.resolve([] as LessonEdit[]),
    ])
    tokenUsage.agent1 = agent1Result.tokens_used
    tokenUsage.cache_creation += agent1Result.cache_creation_tokens ?? 0
    tokenUsage.cache_read += agent1Result.cache_read_tokens ?? 0
    console.log(
      `[orchestrator:sync] Agent 1 complete. Tokens: ${agent1Result.tokens_used}. Exercises: ${allExercises.length}. Coach policy: ${coachPolicy ? "loaded" : "none"}. Usage — coach: ${coachUsage.size}, client: ${clientUsage.size}. Edits read: ${editRows.length}.`,
    )

    // Save conversation (fire-and-forget)
    const genSessionId = `gen-${log.id}`
    saveConversationBatch([
      {
        user_id: requestedBy,
        feature: "program_generation",
        session_id: genSessionId,
        role: "user",
        content: agent1UserMessage,
        metadata: { step: 1, log_id: log.id, client_id: request.client_id },
        tokens_input: null,
        tokens_output: null,
        model_used: null,
      },
      {
        user_id: requestedBy,
        feature: "program_generation",
        session_id: genSessionId,
        role: "assistant",
        content: JSON.stringify(agent1Result.content),
        metadata: { step: 1, log_id: log.id, model: MODEL_SONNET },
        tokens_input: null,
        tokens_output: agent1Result.tokens_used,
        model_used: MODEL_SONNET,
      },
    ])
      .then((saved) => {
        const assistantMsg = saved.find((m: Record<string, unknown>) => m.role === "assistant")
        if (assistantMsg) embedConversationMessage(assistantMsg.id).catch(() => {})
      })
      .catch(() => {})

    const analysis = agent1Result.content
    const allCompressed = allExercises // already compressed from getExercisesForAI
    // What this coach's own changes to past AI programs teach: shortlist scores, plus the marks and the note the
    // selector reads (edit-learning.ts).
    // Read for THIS athlete: an edit made for a client at another level does not count. The recorded level only,
    // never the guessed one; with none, every edit counts.
    const learning = learningFrom(editRows, allCompressed, { level: profile?.experience_level ?? null })
    const editScores = learning.scores
    console.log(
      `[orchestrator:sync] Learned from ${editRows.length} edits: ${learning.lessons.avoid.length} avoid, ` +
        `${learning.lessons.prefer.length} prefer, ${learning.lessons.tendencies.length} tendencies`,
    )

    // Coach instructions become concrete unlock/ban sets against the FULL
    // library, before any filtering narrows it. Resolving after filtering would
    // be pointless — the exercises the coach named are exactly the ones the
    // profile-derived filters tend to remove.
    const intentResolution = resolveIntentToExerciseIds(instructionIntent, allCompressed)
    const unlockedIds = intentResolution.unlockedIds
    console.log(
      `[orchestrator:sync] Instruction intent: ${unlockedIds.size} unlocked, ${intentResolution.bannedIds.size} banned` +
        (intentResolution.unmatched.length > 0 ? `, unmatched: ${intentResolution.unmatched.join("; ")}` : ""),
    )

    // Apply exercise pool filter — preferred (default) biases without hard
    // restricting; strict mode keeps the legacy "only this pool" behavior.
    const poolIds = request.pool_exercise_ids
    const poolMode = request.pool_mode ?? "preferred"
    const poolActive = !!poolIds && poolIds.length > 0 && poolMode === "strict"
    const preferredIds =
      poolIds && poolIds.length > 0 && poolMode === "preferred" ? new Set(poolIds) : undefined
    const poolFiltered = applyPoolFilter(allCompressed, poolIds, "orchestrator", poolMode)

    // Filter by text difficulty level (beginner/intermediate/advanced) to prevent
    // advanced exercises from reaching beginners. Skip when profile is ignored so
    // the full exercise library is available for coach-directed programs.
    // Also skipped in strict pool mode — the coach hand-picked these exact
    // exercises, so difficulty pruning would starve the curated pool.
    // Full programs deliberately keep their pre-2026-10-04 difficulty defaults (full generation is unmeasured on the current model); only Week/Day uses resolveClientDifficulty.
    const clientDifficultyLevel = profile?.experience_level ?? (request.ignore_profile ? "elite" : "beginner")
    // The ceiling comes from the same level the library filter uses, not from the analyzer. Its
    // max_score of 4 then 6 sat below every exercise of an intermediate or advanced athlete's own tier
    // (see working-slots.ts), and its tier disagreed with the library for 5 of 16 measured clients.
    analysis.difficulty_ceiling = difficultyCeilingFor(
      clientDifficultyLevel,
      Array.from({ length: request.duration_weeks }, (_, i) => i + 1),
    )
    // A strict pool is the coach's own list, so nothing in it is marked.
    const workingSlotRules: WorkingSlotRules = {
      floor: poolActive ? null : floorTierFor(profile?.experience_level, profile?.movement_confidence),
      capFiller: !poolActive && !asksForPrepWork(request.additional_instructions),
    }
    console.log(
      `[orchestrator:sync] Working slots: floor=${workingSlotRules.floor ?? "none"}, mobility drills ${workingSlotRules.capFiller ? "kept to prep slots" : "allowed (coach asked, or strict pool)"}`,
    )
    let compressed = poolActive
      ? poolFiltered
      : filterByDifficultyLevel(poolFiltered, clientDifficultyLevel, withPreferredPool(unlockedIds, preferredIds))
    // NOT unlockable: an assessment ceiling is measured evidence, unlike the
    // "beginner" default above, which is only a fallback when no profile exists.
    if (!poolActive && assessmentContext)
      compressed = filterByDifficultyScore(compressed, assessmentContext.maxDifficultyScore)

    // Extract injured joints from client profile for joint-loading filter
    const injuredJoints = extractInjuredJoints(profile?.injury_details)
    if (injuredJoints.length > 0) {
      const beforeCount = compressed.length
      compressed = filterByInjuredJoints(compressed, injuredJoints)
      console.log(
        `[orchestrator:sync] Joint injury filter: ${beforeCount} → ${compressed.length} (excluded high-load on: ${injuredJoints.join(", ")})`,
      )
    }

    // Hard-exclude exercises requiring unavailable equipment. Uses the SAME
    // equipment list the validator enforces, so the candidate pool and
    // validateProgram always agree (no spurious equipment_violation errors).
    // No-equipment exercises are always kept; full-gym clients skip — unless the
    // equipment set is STRICT (an explicit override, or a restriction read out of
    // the coach's instructions), which opts out of both short-circuits.
    // Otherwise skipped in strict pool mode — honor the coach's curated pool
    // over the (often empty) equipment profile.
    // Equipment the coach explicitly asked for counts as available. The profile
    // list is a guess and is EMPTY whenever no profile exists, which silently
    // reduces the whole library to bodyweight-only. An explicit override is not
    // a guess, so prose-inferred equipment does not widen it.
    const resolvedEquipment = resolveEffectiveEquipment({
      override: request.equipment_override,
      // No profile (no client, or "ignore profile") is UNKNOWN equipment, not none.
      profileEquipment: profile ? (profile.available_equipment ?? []) : null,
      defaultEquipment: coachPolicy?.default_equipment,
      libraryEquipment: libraryEquipmentOf(allCompressed),
      intentRequired: instructionIntent.required_equipment,
      intentOnly: instructionIntent.only_equipment,
    })
    const effectiveEquipment = resolvedEquipment.equipment
    console.log(
      `[orchestrator:sync] Equipment source=${resolvedEquipment.source} strict=${resolvedEquipment.strict}: ` +
        (resolvedEquipment.source === "unknown"
          ? `UNKNOWN (no client profile) — all ${effectiveEquipment.length} library items count as available`
          : effectiveEquipment.length > 0
            ? effectiveEquipment.join(", ")
            : "NOTHING (bodyweight only)"),
    )
    if (!poolActive || resolvedEquipment.strict) {
      const beforeCount = compressed.length
      // A Preferred pool passes the guessed equipment like a named exercise;
      // an explicit equipment setting still binds it.
      compressed = filterByAvailableEquipment(
        compressed,
        effectiveEquipment,
        resolvedEquipment.strict ? unlockedIds : withPreferredPool(unlockedIds, preferredIds),
        resolvedEquipment.strict,
      )
      if (compressed.length !== beforeCount) {
        console.log(
          `[orchestrator:sync] Equipment filter: ${beforeCount} → ${compressed.length} (available: ${effectiveEquipment.length > 0 ? effectiveEquipment.join(", ") : "none/bodyweight-only"})`,
        )
      }
    }

    // Unlocked exercises the ASSESSMENT ceiling still removed — reported to the
    // coach rather than silently dropped.
    const survivingIds = new Set(compressed.map((e) => e.id))
    const blockedByAssessment = [...unlockedIds].filter((id) => !survivingIds.has(id))

    console.log(
      `[orchestrator:sync] Exercise filtering: ${allCompressed.length} total → ${compressed.length} after all filters (level: ${clientDifficultyLevel})${poolActive ? ` [pool: ${poolIds!.length}]` : ""}`,
    )

    // A strict pool that matched no usable exercises is a dead end — fail with
    // an actionable message instead of letting the selector run on an empty
    // library and silently persisting a blank program.
    if (poolActive && compressed.length === 0) {
      throw new Error(
        `Exercise Pool matched no usable exercises: the ${poolIds!.length} pool selections may reference removed exercises, or every pool exercise is excluded for this client (injury filter). Update the pool or switch it to Preferred mode.`,
      )
    }

    // In strict pool mode the validator must not enforce the client's equipment
    // profile against exercises the coach deliberately put in the pool — treat
    // the pool's own equipment as available so input filters and validateProgram
    // agree (the input equipment filter is skipped above for the same reason).
    // Same reasoning applies to coach-unlocked exercises: if validateProgram
    // does not treat their equipment as available it raises hard
    // equipment_violation errors against the very exercises the input filter
    // was told to admit, and every retry reproduces them.
    const unlockedEquipment = compressed.filter((e) => unlockedIds.has(e.id)).flatMap((e) => e.equipment_required)
    const validatorEquipment = poolActive
      ? [...new Set([...effectiveEquipment, ...compressed.flatMap((e) => e.equipment_required)])]
      : [...new Set([...effectiveEquipment, ...unlockedEquipment])]

    if (request.split_type) analysis.recommended_split = request.split_type as typeof analysis.recommended_split
    if (request.periodization)
      analysis.recommended_periodization = request.periodization as typeof analysis.recommended_periodization

    await updateJobProgress("profile_complete", 2, `Profile analyzed — ${compressed.length} exercises available`)

    // Check cancellation before Agent 2
    if (await checkCancelled()) {
      console.log("[orchestrator:sync] Job cancelled by user before Agent 2")
      await updateGenerationLog(log.id, { status: "cancelled", duration_ms: Date.now() - startTime })
      return {
        program_id: "",
        validation: { pass: false, issues: [], summary: "Cancelled" },
        token_usage: tokenUsage,
        duration_ms: Date.now() - startTime,
        retries: 0,
      }
    }

    // Agent 2
    await updateJobProgress("designing_structure", 3, "Designing program structure & weekly layout")
    await onProgress?.("Designing program structure", 2, 5)
    const agent2UserMessage = `Profile Analysis:\n${JSON.stringify(analysis)}\n\nTraining Parameters:\n- Duration: ${request.duration_weeks} weeks\n- Sessions per week: ${request.sessions_per_week}\n- Session length: ${request.session_minutes ?? 60} minutes\n- Split type: ${analysis.recommended_split}\n- Periodization: ${analysis.recommended_periodization}\n- Goals: ${request.goals.join(", ")}${coachInstructionsSection}${previousProgramSection}${selfAssessmentSection}${buildPoolPatternSection(compressed, poolActive)}\n\n## Muscle names\ntarget_muscles may only use these values: ${muscleVocabulary(allExercises).join(", ")}`

    console.log("[orchestrator:sync] Running Agent 2 (program architect)...")
    deadline?.assertLive("program architect")
    const agent2Result = await callAgent<ProgramSkeleton>(
      PROGRAM_ARCHITECT_PROMPT,
      agent2UserMessage,
      programSkeletonSchema,
      { model: MODEL_PROGRAM_ARCHITECT, effort: PROGRAM_AGENT_EFFORT, cacheSystemPrompt: true, signal: deadline?.signal },
    )
    tokenUsage.agent2 = agent2Result.tokens_used
    tokenUsage.cache_creation += agent2Result.cache_creation_tokens ?? 0
    tokenUsage.cache_read += agent2Result.cache_read_tokens ?? 0
    const skeleton = agent2Result.content
    // Guarantee each week has unique day_of_week values before slot_ids are used.
    // Two days sharing a day_of_week would collide on slot_ids and collapse into
    // one calendar day with doubled exercises.
    const dayFixes = dedupeSkeletonDaysInPlace(skeleton)
    if (dayFixes.length > 0) {
      console.warn(
        `[orchestrator:sync] Architect emitted ${dayFixes.length} duplicate day(s); reassigned:`,
        dayFixes.map((f) => `wk${f.week_number} d${f.from_day}→d${f.to_day}`).join(", "),
      )
    }
    // The coach's own words only: the policy text lists DISALLOWED techniques by name, which would shield them.
    const techniqueFixes = repairSkeletonTechniques(skeleton, analysis.technique_plan, request.additional_instructions)
    if (techniqueFixes.length > 0) {
      console.warn(
        `[orchestrator:sync] Repaired ${techniqueFixes.length} technique(s) to the week default: ` +
          techniqueFixes.map((f) => `${f.slot_id} ${f.from}→${f.to}`).join(", "),
      )
    }
    if (muscleVocabulary(allExercises).length === 0) {
      console.warn(
        "[orchestrator:sync] Muscle vocabulary is empty (no primary_muscles value has 3+ uses in the library) — the slot normalizer is a no-op this run",
      )
    }
    const slotChanges = normalizeSkeletonInPlace(skeleton.weeks, muscleVocabulary(allExercises))
    if (slotChanges.length > 0) console.log(`[orchestrator:sync] Normalised ${slotChanges.length} slot field(s)`)
    const pctStripped = stripUnrequestedIntensity(skeleton.weeks, combinedInstructions)
    if (pctStripped.length > 0) {
      console.log(`[orchestrator:sync] Cleared ${pctStripped.length} intensity_pct value(s) the coach did not give`)
    }
    // Backfill total_sessions if the AI omitted it or returned 0
    if (!skeleton.total_sessions) {
      skeleton.total_sessions = skeleton.weeks.reduce((sum, w) => sum + w.days.length, 0)
    }
    console.log("[orchestrator:sync] Agent 2 complete. Tokens:", agent2Result.tokens_used)

    saveConversationBatch([
      {
        user_id: requestedBy,
        feature: "program_generation",
        session_id: genSessionId,
        role: "user",
        content: agent2UserMessage,
        metadata: { step: 2, log_id: log.id },
        tokens_input: null,
        tokens_output: null,
        model_used: null,
      },
      {
        user_id: requestedBy,
        feature: "program_generation",
        session_id: genSessionId,
        role: "assistant",
        content: JSON.stringify(agent2Result.content),
        metadata: { step: 2, log_id: log.id },
        tokens_input: null,
        tokens_output: agent2Result.tokens_used,
        model_used: MODEL_PROGRAM_ARCHITECT,
      },
    ])
      .then((saved) => {
        const assistantMsg = saved.find((m: Record<string, unknown>) => m.role === "assistant")
        if (assistantMsg) embedConversationMessage(assistantMsg.id).catch(() => {})
      })
      .catch(() => {})

    const totalSlots = skeleton.weeks.reduce((sum, w) => sum + w.days.reduce((ds, d) => ds + d.slots.length, 0), 0)
    await updateJobProgress(
      "structure_complete",
      4,
      `${skeleton.weeks.length} weeks × ${skeleton.weeks[0]?.days.length ?? 0} days — ${totalSlots} exercise slots`,
    )

    // Pre-filter exercises. effectiveEquipment, NOT the profile: telling the
    // selector it has a full gym while handing it a restricted library is the
    // contradiction that produced the original travel-week bug.
    const constraintsContext = JSON.stringify({
      exercise_constraints: analysis.exercise_constraints,
      available_equipment: effectiveEquipment,
      // Pre-2026-10-04 default kept for full programs (see clientDifficultyLevel).
      client_difficulty: profile?.experience_level ?? "beginner",
      athlete: buildAthleteContext(profile),
    })

    // Fold the instruction-parsed bans and the coach's persistent blocklist into
    // one hard-prune set, and keep what survives it. Mirrors the week
    // orchestrator; see planExclusions for why the ordering matters.
    //
    // There is no cross-day exclusion here — a full program generation builds
    // every day at once, so day-to-day variety is the selector's job.
    const { excludeIds, candidates: candidatesAfterExclusions } = planExclusions({
      candidates: compressed,
      crossDayExcludeIds: [],
      instructionBannedIds: intentResolution.bannedIds,
      blockedIds,
      poolActive,
    })
    console.log(
      `[orchestrator:sync] excludeIds: ${excludeIds.size} ids hard-pruned (${blockedIds.size} blocked)`,
    )

    // Coerce architect-planned patterns the surviving candidates can't fill onto
    // the nearest pattern they CAN, so a small curated pool — or the coach's
    // blocklist — never dead-ends the selector.
    if (poolActive || blockedIds.size > 0) {
      const remaps = remapUncoveredSlotPatterns(skeleton.weeks, candidatesAfterExclusions)
      if (remaps.length > 0) {
        console.log(
          `[orchestrator:sync] Remapped ${remaps.length} slot pattern(s) to available coverage:`,
          remaps.map((r) => `${r.slot_id} ${r.from}→${r.to}`).join(", "),
        )
      }
    }

    const filterOptions = {
      poolActive,
      coachUsage,
      clientUsage,
      preferredIds,
      favoriteIds,
      editScores,
      excludeIds,
      // The generation-log id is unique per run and already persisted, so two
      // identical requests diverge while any single run stays reproducible.
      seed: log.id,
      mmrLambda: 0.7,
    }
    let filtered: CompressedExercise[]
    try {
      filtered = await semanticFilterExercises(compressed, skeleton, effectiveEquipment, analysis, filterOptions)
    } catch {
      filtered = scoreAndFilterExercises(compressed, skeleton, effectiveEquipment, analysis, filterOptions)
    }
    const poolNote = buildPoolNote(
    poolIds,
    filtered.length,
    poolMode,
    poolIds?.length,
    preferredIds ? allCompressed.filter((e) => preferredIds.has(e.id)).map((e) => ({ id: e.id, name: e.name })) : undefined,
  )

    // Check cancellation before Agent 3
    if (await checkCancelled()) {
      console.log("[orchestrator:sync] Job cancelled by user before Agent 3")
      await updateGenerationLog(log.id, { status: "cancelled", duration_ms: Date.now() - startTime })
      return {
        program_id: "",
        validation: { pass: false, issues: [], summary: "Cancelled" },
        token_usage: tokenUsage,
        duration_ms: Date.now() - startTime,
        retries: 0,
      }
    }

    // ─── Week-by-Week Agent 3 with Dedup Verification ──────────────────────
    await updateJobProgress(
      "selecting_exercises",
      5,
      `Selecting exercises week-by-week for ${totalSlots} slots across ${skeleton.weeks.length} weeks`,
    )
    await onProgress?.("Selecting exercises", 3, 5, `0/${skeleton.weeks.length} weeks`)
    console.log(
      "[orchestrator:sync] Running Agent 3 (exercise selection) week-by-week with",
      filtered.length,
      "filtered exercises...",
    )
    const completedWeeksSync: WeekAssignment[] = []
    // Pre-2026-10-04 default kept for full programs (see clientDifficultyLevel).
    const clientDifficultySync = profile?.experience_level ?? "beginner"

    // Build an exercise ID set for quick lookup to strip hallucinated IDs
    const exerciseIdSet = new Set(compressed.map((e) => e.id))

    // ── Incremental persistence ────────────────────────────────────────────
    // Every finished week is written to the program as soon as it lands, and
    // the program row itself is created on the first one. Before this, the
    // program was only created after the LAST week, so a run that ran out of
    // time — routine past ~3 weeks against the 540s ceiling — threw away every
    // week it had already paid for. See ai/generation-continuation.ts.
    const { slotLookup, slotDetailsLookup } = buildSlotLookups(skeleton.weeks)
    const weekDurationsMs: number[] = []
    let createdProgramId: string | null = null
    let budgetExhausted = false

    const programCategory = deriveProgramCategory(request.goals)
    const programDifficulty = mapDifficulty(profile?.experience_level ?? null)
    const goalsLabel = request.goals
      .map((g) => g.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()))
      .join(" & ")
    const splitLabel = skeleton.split_type.replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase())
    const programName = request.client_id
      ? `${clientName}'s ${request.duration_weeks}-Week ${goalsLabel} Program`
      : `${request.duration_weeks}-Week ${goalsLabel} Program`

    // Created lazily, on the first week that actually produced exercises, so a
    // failure or cancellation before then still leaves no empty shell program
    // in the coach's list — exactly as it behaved before.
    async function ensureProgram(): Promise<string> {
      if (createdProgramId) return createdProgramId
      const created = await createProgram({
        name: programName,
        description: `A ${request.duration_weeks}-week ${splitLabel.toLowerCase()} program designed for ${goalsLabel.toLowerCase()}, training ${request.sessions_per_week}x per week. ${skeleton.notes}`,
        category: [programCategory],
        difficulty: programDifficulty,
        tier: request.tier ?? "premium",
        duration_weeks: request.duration_weeks,
        sessions_per_week: request.sessions_per_week,
        split_type: skeleton.split_type,
        periodization: skeleton.periodization,
        is_public: request.is_public ?? false,
        is_ai_generated: true,
        // Validation and token totals are only known once the run ends; the
        // final update below rewrites this whole object.
        ai_generation_params: {
          request,
          generation_state: { status: "in_progress", total_weeks: skeleton.weeks.length },
        },
        is_active: true,
        created_by: requestedBy,
        price_cents: request.price_cents ?? null,
        // Never the column default: an unpriced "one_time" program cannot be saved from the Edit dialog.
        payment_type: request.price_cents ? "one_time" : "free",
      })
      createdProgramId = created.id as string
      console.log(`[orchestrator:sync] Program ${createdProgramId} created — committing weeks as they finish`)
      return createdProgramId
    }

    // Labelled so an abort raised deep in the retry loop can leave BOTH loops
    // without discarding the weeks already committed.
    let abortError: unknown = null
    // Repeating a staple is the point, so prior weeks are compared without them.
    const staples = request.staple_exercises ?? []
    const stapleMisses = new Map<number, string[]>()
    // What the coach named, pooled or made a staple for THIS program outranks the history: never marked "avoid".
    // poolIds covers both pool modes: preferredIds is only set for a Preferred pool.
    const programChoiceIds = new Set([...unlockedIds, ...(poolIds ?? []), ...staples.map((s) => s.exercise_id)])
    const coachMarks = coachMarksFor(learning.lessons, programChoiceIds)
    const lessonsNote = formatLessonsNote(learning.lessons)
    // Distinct exercises, across every week this run generates.
    const usedMarked = { avoid: new Set<string>(), prefer: new Set<string>() }
    weekLoop: for (const week of skeleton.weeks) {
      // Stop before starting a week there is no time to finish: a week aborted
      // mid-flight costs its whole spend and produces nothing.
      if (deadline && !canFitAnotherWeek(deadline.remainingMs(), weekDurationsMs)) {
        console.log(
          `[orchestrator:sync] Budget too short for week ${week.week_number} (${Math.round(deadline.remainingMs() / 1000)}s left) — handing the rest to a continuation chain`,
        )
        budgetExhausted = true
        break
      }
      const weekStartedAt = Date.now()
      const weekNum = week.week_number
      const weekSkeleton = extractWeekSkeleton(skeleton.weeks, weekNum)
      if (!weekSkeleton) continue

      const priorWeeksForVariety = withoutStaples(completedWeeksSync, staples)
      const priorContext = buildPriorWeekContext(priorWeeksForVariety, skeleton.weeks)
      const dueStaples = staplesDueInWeek(staples, weekNum)
      const dueStapleNote = stapleNote(dueStaples, candidatesAfterExclusions)
      const weekSkeletonPayload = {
        weeks: [weekSkeleton],
        split_type: skeleton.split_type,
        periodization: skeleton.periodization,
        total_sessions: weekSkeleton.days.length,
        notes: skeleton.notes,
      }

      const weekTotalSlots = weekSkeleton.days.reduce((sum, d) => sum + d.slots.length, 0)
      console.log(
        `[orchestrator:sync] Week ${weekNum}/${skeleton.weeks.length} (${weekTotalSlots} slots, ${completedWeeksSync.length} prior weeks)`,
      )

      // Per-week progression filter — tightens library for early weeks.
      // Skipped in strict pool mode (mirrors the input-filter skips): pruning
      // the curated pool per week can empty it entirely for beginner clients.
      const thisWeekLibrary = poolActive
        ? filtered
        : filterByProgressionPhase(filtered, clientDifficultySync, weekNum, unlockedIds)
      // What the coach named, pooled or made a staple is never marked. Neither is an exercise the coach keeps
      // putting into programs themselves: their own repeated choice outranks the general rule.
      const prepOnly = prepOnlyIds(thisWeekLibrary, weekSkeleton, workingSlotRules, {
        avoidIds: priorContext.excluded_exercise_ids,
        exemptIds: new Set([...programChoiceIds, ...learning.lessons.prefer.map((item) => item.exercise_id)]),
      })
      const thisWeekLibraryText = formatLibraryWithPrepOnly(thisWeekLibrary, prepOnly, coachMarks)
      console.log(
        `[orchestrator:sync] Week ${weekNum}: ${prepOnly.size} of ${thisWeekLibrary.length} library exercises marked prep-only`,
      )

      // Check cancellation between weeks
      if (await checkCancelled()) {
        console.log("[orchestrator:sync] Job cancelled by user during week-by-week generation")
        await updateGenerationLog(log.id, { status: "cancelled", duration_ms: Date.now() - startTime })
        return {
          program_id: "",
          validation: { pass: false, issues: [], summary: "Cancelled" },
          token_usage: tokenUsage,
          duration_ms: Date.now() - startTime,
          retries: 0,
        }
      }

      let weekAssignment: ExerciseAssignment | null = null
      let weekValidation: ValidationResult | null = null

      for (let attempt = 0; attempt <= MAX_RETRIES; attempt++) {
        let feedbackSection = ""
        if (attempt > 0 && weekValidation !== null) {
          const errorIssues = weekValidation.issues.filter((i) => i.type === "error")
          feedbackSection = `\n\nPREVIOUS ATTEMPT FAILED VALIDATION. Issues to fix:\n${JSON.stringify(errorIssues)}\n\nPlease fix ALL errors and try again.`
        }

        let dedupFeedback = ""
        if (attempt > 0 && weekAssignment) {
          const dedupResult = verifyWeekDiversity(
            { week_number: weekNum, assignments: weekAssignment.assignments },
            priorWeeksForVariety,
            skeleton.weeks,
          )
          if (!dedupResult.pass) {
            const repetitionIssues = dedupResult.issues
              .filter((i) => i.severity === "error")
              .map((i) => `- ${i.message}`)
              .join("\n")
            dedupFeedback = `\n\nEXERCISE REPETITION DETECTED — you MUST choose DIFFERENT exercises:\n${repetitionIssues}\n\nSelect alternative exercises from the library that STILL MATCH the slot's movement_pattern, target_muscles, and role — but use a different exercise_id. Do NOT pick random exercises just to avoid repetition. Vary by equipment (dumbbell→cable→machine), angle, or stance while keeping the same training purpose.`
          }
        }

        // Within-week duplicate feedback — same exercise_id reused on the same day
        // OR across two days of this week (warm-up / cool-down excepted).
        let withinWeekFeedback = ""
        if (attempt > 0 && weekAssignment) {
          const withinResult = verifyWithinWeekDuplicates(weekAssignment.assignments, weekSkeleton)
          if (!withinResult.pass) {
            const withinIssues = withinResult.issues.map((i) => `- ${i.message}`).join("\n")
            withinWeekFeedback = `\n\nWITHIN-WEEK DUPLICATES DETECTED — the same exercise was used more than once in this week (same day or across days):\n${withinIssues}\n\nEvery working slot must have a UNIQUE exercise_id within the week. Replace duplicates with DIFFERENT exercises that still match each slot's movement_pattern, target_muscles, and role — vary by equipment (dumbbell→cable→machine), stance (bilateral→unilateral), angle, or training intent.`
          }
        }

        // Stable prefix — identical across the 3 attempts for this week. Cache it.
        const agent3StablePrefix = `Program Skeleton (Week ${weekNum} of ${skeleton.weeks.length}):\n${JSON.stringify(weekSkeletonPayload)}\n\nConstraints:\n${constraintsContext}\n\nExercise Library (${thisWeekLibrary.length} exercises, pre-filtered for relevance):\n${thisWeekLibraryText}${poolNote}${dueStapleNote}${lessonsNote}\n\n${priorContext.prompt_text}${coachInstructionsSection}${previousProgramSection}${selfAssessmentSection}`
        // Variable suffix — only present on retries (attempt > 0).
        const agent3VariableSuffix = `${feedbackSection}${dedupFeedback}${withinWeekFeedback}`.trim() || "Begin."

        // Outside the model call: a spent budget must end the run, not become
        // another attempt that cannot possibly finish.
        try {
          deadline?.assertLive(`exercise selector — week ${weekNum} (attempt ${attempt + 1}/${MAX_RETRIES + 1})`)
        } catch (expired) {
          abortError = expired
          budgetExhausted = true
          break weekLoop
        }
        try {
          console.log(`[orchestrator:sync] Week ${weekNum} attempt ${attempt + 1}/${MAX_RETRIES + 1}...`)
          const agent3Result: AgentCallResult<ExerciseAssignment> = await callAgent<ExerciseAssignment>(
            EXERCISE_SELECTOR_PROMPT,
            agent3VariableSuffix,
            exerciseAssignmentSchema,
            {
              model: MODEL_EXERCISE_SELECTOR,
              effort: PROGRAM_AGENT_EFFORT,
              cacheSystemPrompt: true,
              cachedUserPrefix: agent3StablePrefix,
              signal: deadline?.signal,
            },
          )
          tokenUsage.agent3 += agent3Result.tokens_used
          tokenUsage.cache_creation += agent3Result.cache_creation_tokens ?? 0
          tokenUsage.cache_read += agent3Result.cache_read_tokens ?? 0
          weekAssignment = agent3Result.content

          // Strip hallucinated exercise IDs
          const validCount = weekAssignment.assignments.length
          weekAssignment.assignments = weekAssignment.assignments.filter((a) => exerciseIdSet.has(a.exercise_id))
          const strippedCount = validCount - weekAssignment.assignments.length
          if (strippedCount > 0) {
            console.warn(`[orchestrator:sync] Week ${weekNum}: Stripped ${strippedCount} hallucinated exercise IDs`)
          }
          if (dueStaples.length > 0) {
            const staplesResult = placeStaples(weekAssignment.assignments, weekSkeleton, dueStaples, candidatesAfterExclusions)
            stapleMisses.set(weekNum, staplesResult.unplaced) // the last attempt's is the one kept
            console.log(
              `[orchestrator:sync] Week ${weekNum} staples: ${dueStaples.length} due, ${staplesResult.placed.length} placed by code` +
                (staplesResult.unplaced.length ? `, NOT placed: ${staplesResult.unplaced.join(", ")}` : ""),
            )
          }

          console.log(`[orchestrator:sync] Week ${weekNum} Agent 3: ${weekAssignment.assignments.length} assignments`)

          // Code-based validation (single-week)
          weekValidation = validateProgram(
            weekSkeletonPayload as ProgramSkeleton,
            weekAssignment,
            analysis,
            compressed,
            validatorEquipment,
            clientDifficultySync,
            assessmentContext?.maxDifficultyScore,
          )

          // Dedup verification against prior weeks
          const dedupResult = verifyWeekDiversity(
            { week_number: weekNum, assignments: weekAssignment.assignments },
            priorWeeksForVariety,
            skeleton.weeks,
          )
          console.log(`[orchestrator:sync] Week ${weekNum} dedup: ${dedupResult.summary}`)

          if (!dedupResult.pass) {
            for (const issue of dedupResult.issues.filter((i) => i.severity === "error")) {
              weekValidation.issues.push({
                type: "error",
                category: "exercise_repetition",
                message: issue.message,
                slot_ref: issue.slot_id,
              })
            }
            weekValidation.pass = false
          }

          // Within-week duplicate verification — no exercise_id may appear more
          // than once in this week (same day or across days), warm-up/cool-down
          // excepted. verifyWeekDiversity only compares against PRIOR weeks, so
          // this is the only check that catches same-week repeats.
          const withinWeekResult = verifyWithinWeekDuplicates(weekAssignment.assignments, weekSkeleton)
          console.log(`[orchestrator:sync] Week ${weekNum} within-week: ${withinWeekResult.summary}`)
          if (!withinWeekResult.pass) {
            for (const issue of withinWeekResult.issues) {
              weekValidation.issues.push({
                type: "error",
                category: "exercise_repetition",
                message: issue.message,
                slot_ref: issue.slot_ids[0],
              })
            }
            weekValidation.pass = false
          }

          // Technique plan validation (Agent 2 output check)
          const skelCheck = validateSkeletonAgainstAnalysis(
            weekSkeletonPayload as unknown as Parameters<typeof validateSkeletonAgainstAnalysis>[0],
            analysis as unknown as Parameters<typeof validateSkeletonAgainstAnalysis>[1],
            request.additional_instructions,
          )
          if (!skelCheck.ok) {
            for (const v of skelCheck.violations) {
              weekValidation.issues.push({ type: "error", category: "technique_plan_violation", message: v })
            }
            weekValidation.pass = false
          }

          // Difficulty ceiling validation (Agent 3 output check)
          if (weekAssignment) {
            const slotInWeek = new Map<string, number>()
            for (const day of weekSkeleton.days) for (const slot of day.slots) slotInWeek.set(slot.slot_id, weekNum)
            const ceilingCheck = validateAssignmentAgainstCeiling(
              weekAssignment,
              analysis.difficulty_ceiling,
              slotInWeek,
              compressed.map((e) => ({ id: e.id, difficulty: e.difficulty, difficulty_score: e.difficulty_score })),
              unlockedIds,
            )
            if (!ceilingCheck.ok) {
              for (const v of ceilingCheck.violations) {
                weekValidation.issues.push({ type: "error", category: "difficulty_ceiling_violation", message: v })
              }
              weekValidation.pass = false
            }
          }

          // Marked exercises in working slots: a stray one is left, more than one in ten goes back.
          const workingSlotMisses = findWorkingSlotMisses(weekAssignment.assignments, weekSkeleton, prepOnly)
          console.log(
            `[orchestrator:sync] Week ${weekNum} working slots: ${workingSlotMisses.length} of ${countNonPrepSlots(weekSkeleton)} hold a prep-only exercise` +
              (workingSlotMisses.length > 0 ? ` (${workingSlotMisses.map((m) => m.exercise_name).join("; ")})` : ""),
          )
          if (shouldRetryForMisses(workingSlotMisses.length, countNonPrepSlots(weekSkeleton))) {
            weekValidation.issues.push({
              type: "error",
              category: "prep_only_in_working_slot",
              message: buildMissFeedback(workingSlotMisses),
            })
            weekValidation.pass = false
          }

          const errors = weekValidation.issues.filter((i) => i.type === "error")
          if (errors.length > 0) {
            console.log(
              `[orchestrator:sync] Week ${weekNum} errors:`,
              errors.map((e) => e.message),
            )
          }

          if (weekValidation.pass || !weekValidation.issues.some((i) => i.type === "error")) break
          console.log(`[orchestrator:sync] Week ${weekNum} retrying...`)
          retries++
        } catch (agentError) {
          // An abort is terminal — retrying would spend wall-clock that is
          // already gone, which is the exact failure the deadline prevents.
          // Leave the whole loop so the weeks already committed are kept and
          // the rest can be handed to a continuation chain.
          if (isAbortError(agentError)) {
            abortError = agentError
            budgetExhausted = true
            break weekLoop
          }
          console.error(
            `[orchestrator:sync] Week ${weekNum} attempt ${attempt + 1} error:`,
            agentError instanceof Error ? agentError.message : agentError,
          )
          if (attempt === MAX_RETRIES) {
            throw new Error(
              `Exercise selection failed for week ${weekNum} after ${MAX_RETRIES + 1} attempts: ${agentError instanceof Error ? agentError.message : "Unknown error"}`,
            )
          }
          retries++
        }
      }

      if (!weekAssignment) throw new Error(`Failed to generate exercises for week ${weekNum}`)

      // Last-resort within-week deduplication. The retry loop fixes most
      // duplicates, but when retries are exhausted we otherwise accept the bad
      // output with a warning. Enforce the "no exercise_id more than once per
      // week (and therefore per day)" invariant programmatically before the
      // week is committed — warm-up / cool-down anchors excepted.
      const weekDedupSwap = dedupAssignmentsInPlace(weekAssignment.assignments, weekSkeleton, thisWeekLibrary, {
        equipment: effectiveEquipment,
        difficulty: clientDifficultySync,
      })
      if (weekDedupSwap.swapped_count > 0 || weekDedupSwap.unresolved.length > 0) {
        console.log(
          `[orchestrator:sync] Week ${weekNum} post-hoc dedup: ${weekDedupSwap.summary}` +
            (weekDedupSwap.swaps.length > 0
              ? `\n  swaps: ${weekDedupSwap.swaps
                  .map((s) => `${s.from_exercise_name} → ${s.to_exercise_name} (day ${s.day_of_week})`)
                  .join("; ")}`
              : "") +
            (weekDedupSwap.unresolved.length > 0
              ? `\n  unresolved: ${weekDedupSwap.unresolved.map((u) => `${u.exercise_name} (day ${u.day_of_week})`).join("; ")}`
              : ""),
        )
      }

      // Commit this week before starting the next one. Everything written here
      // survives a later timeout, a crash, or a cancellation.
      const weekProgramId = await ensureProgram()
      const weekRows = buildExerciseRows(
        weekAssignment.assignments,
        slotLookup,
        slotDetailsLookup,
        weekProgramId,
        undefined,
        {
          nameById: new Map(allExercises.map((e: { id: string; name: string }) => [e.id, e.name])),
          athleteSport: normalizeSport(profile?.sport),
        },
      )
      await bulkAddExercisesToProgram(weekRows)

      completedWeeksSync.push({ week_number: weekNum, assignments: weekAssignment.assignments })
      const weekMarked = markedPicks(
        weekAssignment.assignments,
        coachMarks,
        new Map(weekSkeleton.days.flatMap((d) => d.slots.map((s) => [s.slot_id, s.role] as const))),
      )
      for (const id of weekMarked.avoid) usedMarked.avoid.add(id)
      for (const id of weekMarked.prefer) usedMarked.prefer.add(id)
      if (coachMarks.size > 0) {
        console.log(
          `[orchestrator:sync] Week ${weekNum} lessons: ${weekMarked.avoid.length} avoid-marked and ${weekMarked.prefer.length} prefer-marked exercises picked`,
        )
      }
      weekDurationsMs.push(Date.now() - weekStartedAt)
      console.log(
        `[orchestrator:sync] Week ${weekNum} complete — ${weekRows.length} exercises saved in ${Math.round((Date.now() - weekStartedAt) / 1000)}s`,
      )

      await updateJobProgress(
        "selecting_exercises",
        5,
        `Week ${weekNum}/${skeleton.weeks.length} done — ${completedWeeksSync.reduce((s, w) => s + w.assignments.length, 0)} exercises so far`,
      )
      await onProgress?.("Selecting exercises", 3, 5, `Week ${weekNum}/${skeleton.weeks.length} done`)
    }

    // Ran out of time before a single week landed: nothing was saved, so this
    // is an ordinary failure. Rethrow the original abort — it names the stage.
    if (budgetExhausted && completedWeeksSync.length === 0) {
      throw abortError ?? new Error("Program generation ran out of time before any week could be built")
    }

    // Merge all week assignments
    const allAssignmentsSync = completedWeeksSync.flatMap((w) => w.assignments)
    const assignment: ExerciseAssignment = { assignments: allAssignmentsSync, substitution_notes: [] }

    // Weeks the budget did not reach are continued in their own jobs, so
    // validation and the dedup report must only cover what was actually built —
    // measuring the full skeleton would report every unbuilt week as missing.
    const builtWeekNumbers = new Set(completedWeeksSync.map((w) => w.week_number))
    const isPartial = completedWeeksSync.length < skeleton.weeks.length
    const builtSkeleton: ProgramSkeleton = isPartial
      ? { ...skeleton, weeks: skeleton.weeks.filter((w) => builtWeekNumbers.has(w.week_number)) }
      : skeleton

    // Full-program dedup report
    const syncRepetitionReport = analyzeFullProgramRepetition(withoutStaples(completedWeeksSync, staples), builtSkeleton.weeks)
    console.log(`[orchestrator:sync] Full program repetition: ${syncRepetitionReport.summary}`)

    // Full-program validation
    const validation = validateProgram(
      builtSkeleton,
      assignment,
      analysis,
      compressed,
      validatorEquipment,
      clientDifficultySync,
      assessmentContext?.maxDifficultyScore,
    )

    if (!syncRepetitionReport.pass) {
      validation.issues.push({
        type: "warning",
        category: "exercise_repetition",
        message: syncRepetitionReport.summary,
      })
    }

    // Tell the coach when an instruction could not be honoured, instead of
    // silently producing a program that ignores it.
    for (const phrase of intentResolution.unmatched) {
      validation.issues.push({
        type: "warning",
        category: "instruction_unmatched",
        message: `You asked for "${phrase}" but no exercise in the library matches it.`,
      })
    }
    for (const [weekNum, ids] of stapleMisses) {
      for (const id of ids) {
        const name = allCompressed.find((e) => e.id === id)?.name ?? id
        validation.issues.push({
          type: "warning",
          category: "staple_not_placed",
          message: `Staple "${name}" is missing from week ${weekNum}: no slot that week fits its movement pattern, or it is blocked or ruled out for this client.`,
        })
      }
    }
    for (const id of blockedByAssessment) {
      const blocked = allCompressed.find((e) => e.id === id)
      validation.issues.push({
        type: "warning",
        category: "instruction_blocked_by_assessment",
        message: `"${blocked?.name ?? id}" was requested but exceeds this client's assessed difficulty ceiling.`,
      })
    }

    const finalErrors = validation.issues.filter((i) => i.type === "error")
    const finalWarnings = validation.issues.filter((i) => i.type === "warning")
    console.log("[orchestrator:sync] Final validation:", {
      pass: validation.pass,
      errors: finalErrors.length,
      warnings: finalWarnings.length,
    })
    if (finalErrors.length > 0) {
      console.log("[orchestrator:sync] Validation ERRORS:")
      finalErrors.forEach((e, i) => console.log(`  ${i + 1}. ${e.message}`))
    }

    await updateJobProgress(
      "validated",
      6,
      `${assignment.assignments.length} exercises assigned — ${validation.pass ? "all checks passed" : `${finalWarnings.length} warnings`}`,
    )
    await onProgress?.(
      "Validating program",
      4,
      5,
      `${assignment.assignments.length} exercises — ${validation.pass ? "all checks passed" : `${finalWarnings.length} warnings`}`,
    )

    // The program and every finished week are already saved — the loop commits
    // as it goes. All that remains is stamping the run's verdict onto the row.
    const program = { id: await ensureProgram() }

    await updateJobProgress("saving_program", 7, `Saving program with ${assignment.assignments.length} exercises`)
    await onProgress?.("Saving program", 5, 5)

    // Hand any weeks the budget did not reach to a chain of week_generation
    // jobs, each getting its own fresh 540s (see ai/generation-continuation.ts).
    let partial: OrchestrationResult["partial"]
    if (isPartial) {
      const lastBuiltWeek = Math.max(...completedWeeksSync.map((w) => w.week_number))
      const nextWeek = lastBuiltWeek + 1
      // Never point a continuation past the program's own length: the week
      // orchestrator only FILLS a week within duration_weeks and would append a
      // brand-new week beyond it.
      const finalWeek = Math.min(skeleton.weeks.length, request.duration_weeks)
      const continuation: ContinuationMeta = {
        final_week: finalWeek,
        origin: "program_generation",
        origin_job_id: firebaseJobId ?? null,
        origin_log_id: log.id,
        notify_email: notifyEmail ?? null,
      }
      const continuationJobId =
        nextWeek <= finalWeek
          ? await enqueueWeekContinuation(
              {
                program_id: program.id,
                client_id: request.client_id ?? null,
                admin_instructions: combinedInstructions || null,
                pool_exercise_ids: request.pool_exercise_ids ?? null,
                pool_mode: request.pool_mode ?? "preferred",
                ignore_profile: request.ignore_profile ?? false,
                equipment_override: request.equipment_override ?? null,
              },
              nextWeek,
              continuation,
              requestedBy,
              requestedBy,
              firebaseJobId ?? null,
            )
          : null
      partial = {
        weeks_completed: completedWeeksSync.length,
        total_weeks: skeleton.weeks.length,
        next_week: nextWeek,
        continuation_job_id: continuationJobId,
      }
      console.log(
        `[orchestrator:sync] Partial run: ${completedWeeksSync.length}/${skeleton.weeks.length} weeks saved; week ${nextWeek} queued as ${continuationJobId ?? "NOTHING (enqueue failed)"}`,
      )
    }

    await updateProgram(program.id, {
      ai_generation_params: {
        request,
        analysis_summary: {
          split: analysis.recommended_split,
          periodization: analysis.recommended_periodization,
          training_age: analysis.training_age_category,
          constraints_count: analysis.exercise_constraints.length,
        },
        validation: {
          pass: validation.pass,
          warnings: validation.issues.filter((i) => i.type === "warning").length,
          errors: validation.issues.filter((i) => i.type === "error").length,
          issues: validation.issues,
        },
        token_usage: tokenUsage,
        generation_state: {
          status: isPartial ? "continuing" : "complete",
          weeks_completed: completedWeeksSync.length,
          total_weeks: skeleton.weeks.length,
          ...(partial ? { next_week: partial.next_week, continuation_job_id: partial.continuation_job_id } : {}),
        },
      },
    })

    // Update log
    const durationMs = Date.now() - startTime
    tokenUsage.total = tokenUsage.agent1 + tokenUsage.agent2 + tokenUsage.agent3

    await updateGenerationLog(log.id, {
      program_id: program.id,
      status: "completed",
      tokens_used: tokenUsage.total,
      cache_creation_tokens: tokenUsage.cache_creation,
      cache_read_tokens: tokenUsage.cache_read,
      duration_ms: durationMs,
      completed_at: new Date().toISOString(),
      output_summary: {
        program_id: program.id,
        program_name: programName,
        exercises_assigned: assignment.assignments.length,
        validation_pass: validation.pass,
        warnings: validation.issues.filter((i) => i.type === "warning").length,
        retries,
        // A partial run IS a success: the weeks below are saved and the rest are
        // queued. Recorded so the log can be told apart from a complete run.
        ...(partial
          ? {
              partial: true,
              weeks_completed: partial.weeks_completed,
              total_weeks: partial.total_weeks,
              continuation_job_id: partial.continuation_job_id,
            }
          : {}),
        cache_creation_tokens: tokenUsage.cache_creation,
        cache_read_tokens: tokenUsage.cache_read,
        // What the coach's instructions actually did to the candidate library.
        instruction_intent: {
          required_equipment: instructionIntent.required_equipment,
          excluded_equipment: instructionIntent.excluded_equipment,
          unlocked_count: unlockedIds.size,
          banned_count: intentResolution.bannedIds.size,
          unmatched: intentResolution.unmatched,
          blocked_by_assessment: blockedByAssessment.length,
        },
        selection_seed: log.id,
        // What the coach's past edits did to this run (Settings > AI Program Policy, "Used in your latest
        // programs"). Counts cover the weeks this run generated.
        lessons: {
          // Marks this run applied (after the exemptions), and how many different marked exercises it used.
          avoid_marked: [...coachMarks.values()].filter((m) => m.mark === "avoid").length,
          prefer_marked: [...coachMarks.values()].filter((m) => m.mark === "prefer").length,
          // The level the lessons were read for; null when the profile records none and every edit counted.
          level: profile?.experience_level ?? null,
          avoid_used: usedMarked.avoid.size,
          prefer_used: usedMarked.prefer.size,
          tendencies: learning.lessons.tendencies.map((t) => `${t.direction}:${t.kind}`),
          equipment_source: resolvedEquipment.source,
        },
      },
    })

    const cacheHitRate =
      tokenUsage.cache_read + tokenUsage.cache_creation > 0
        ? tokenUsage.cache_read / (tokenUsage.cache_read + tokenUsage.cache_creation)
        : 0
    console.log(
      `[orchestrator:sync] Cache stats — writes: ${tokenUsage.cache_creation}, reads: ${tokenUsage.cache_read}, hit rate: ${(cacheHitRate * 100).toFixed(1)}%`,
    )

    // Record exercise usage for future variety enforcement (fire-and-forget, never blocks)
    const usageProgramId = program.id
    if (usageProgramId) {
      const slotToDayMap = new Map<string, number>()
      for (const week of skeleton.weeks) {
        for (const day of week.days) {
          for (const slot of day.slots) slotToDayMap.set(slot.slot_id, day.day_of_week)
        }
      }
      const usageRows = completedWeeksSync.flatMap((w) =>
        w.assignments.map((a) => ({
          exercise_id: a.exercise_id,
          week_number: w.week_number,
          day_number: slotToDayMap.get(a.slot_id) ?? 1,
        })),
      )
      recordUsageFromFn({
        coach_id: requestedBy,
        client_id: request.client_id ?? null,
        program_id: usageProgramId,
        rows: usageRows,
      }).catch((e) =>
        console.warn("[orchestrator:sync] recordUsage failed (non-blocking):", e instanceof Error ? e.message : e),
      )
    }

    return { program_id: program.id, validation, token_usage: tokenUsage, duration_ms: durationMs, retries, partial }
  } catch (error) {
    const durationMs = Date.now() - startTime
    tokenUsage.total = tokenUsage.agent1 + tokenUsage.agent2 + tokenUsage.agent3
    const errorMessage = error instanceof Error ? error.message : "Unknown error during program generation"
    console.error("[orchestrator:sync] PIPELINE FAILED:", errorMessage)

    await updateGenerationLog(log.id, {
      status: "failed",
      error_message: errorMessage,
      tokens_used: tokenUsage.total,
      duration_ms: durationMs,
    }).catch((e) => console.error("Failed to update generation log:", e))

    throw error
  }
}
