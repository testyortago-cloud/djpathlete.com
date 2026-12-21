"use client"

import { useState, useEffect, useCallback, useRef, useMemo } from "react"
import { NoEquipmentNotice } from "@/components/admin/NoEquipmentNotice"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { COACH_EMAIL } from "@/lib/constants"
import Link from "next/link"
import { motion, AnimatePresence } from "framer-motion"
import { subscribeToJob, type JobSnapshot } from "@/lib/firebase/job-subscription"
import {
  Sparkles,
  Loader2,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  Zap,
  Clock,
  Brain,
  Globe,
  Lock,
  ChevronDown,
  ChevronUp,
  ChevronLeft,
  ChevronRight,
  Dumbbell,
  Target,
  ClipboardList,
  Info,
  UserPlus,
  Layers,
  Ban,
  ClipboardCheck,
} from "lucide-react"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Badge } from "@/components/ui/badge"
import { Checkbox } from "@/components/ui/checkbox"
import { Textarea } from "@/components/ui/textarea"
import { Switch } from "@/components/ui/switch"
import { cn } from "@/lib/utils"
import { SPLIT_TYPES, PERIODIZATION_TYPES, PROGRAM_TIERS } from "@/lib/validators/program"
import {
  FITNESS_GOALS,
  GOAL_LABELS,
  SESSION_DURATIONS,
  EQUIPMENT_LABELS,
  LEVEL_LABELS,
  DAY_NAMES,
  TIME_EFFICIENCY_LABELS,
  TECHNIQUE_LABELS,
  GENDER_LABELS,
  MOVEMENT_CONFIDENCE_LABELS,
  SLEEP_LABELS,
  STRESS_LABELS,
  OCCUPATION_LABELS,
} from "@/lib/validators/questionnaire"
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs"
import { parseProfileSummary, hasQuestionnaireData, type ProfileSummary } from "@/lib/profile-utils"
import { useFormTour } from "@/hooks/use-form-tour"
import { FormTour } from "@/components/admin/FormTour"
import { TourButton } from "@/components/admin/TourButton"
import { getAiGenerateTourSteps } from "@/lib/tour-steps"
import { AssignProgramDialog } from "@/components/admin/AssignProgramDialog"
import { TemplateSelector } from "@/components/admin/TemplateSelector"
import { NotifyWhenDoneToggle } from "@/components/admin/NotifyWhenDoneToggle"
import { useAiJobsDock } from "@/hooks/use-ai-jobs-dock"
import type { User, ClientProfile, Exercise } from "@/types/database"
import { ExercisePool } from "@/components/admin/ExercisePool"
import { BlockedExercisePanel } from "@/components/admin/BlockedExercisePanel"
import { MAX_COACH_INSTRUCTIONS, MAX_STAPLES } from "@/lib/validators/ai-generation"
import { InstructionsLength } from "@/components/admin/InstructionsLength"
import { formatFieldErrorList, summarizeApiError } from "@/lib/errors/humanize"

// ─── Constants ───────────────────────────────────────────────────────────────

const SPLIT_TYPE_LABELS: Record<string, string> = {
  full_body: "Full Body",
  upper_lower: "Upper/Lower",
  push_pull_legs: "Push/Pull/Legs",
  push_pull: "Push/Pull",
  body_part: "Body Part",
  movement_pattern: "Movement Pattern",
  custom: "Custom",
}

const PERIODIZATION_LABELS: Record<string, string> = {
  linear: "Linear",
  undulating: "Undulating",
  block: "Block",
  reverse_linear: "Reverse Linear",
  none: "None",
}

const TIER_LABELS: Record<string, string> = {
  generalize: "Standard",
  premium: "Premium",
}

const TIER_DESCRIPTIONS: Record<string, string> = {
  generalize: "Client can log workouts and track progress",
  premium: "Everything in Standard, plus personalized AI coaching feedback",
}

const GENERATION_STEPS = [
  { key: "analyzing_profile", label: "Analyzing client profile", icon: Brain },
  { key: "profile_complete", label: "Profile analysis complete", icon: CheckCircle2 },
  { key: "designing_structure", label: "Designing program structure", icon: Sparkles },
  { key: "structure_complete", label: "Program structure ready", icon: CheckCircle2 },
  { key: "selecting_exercises", label: "Selecting exercises", icon: Zap },
  { key: "validated", label: "Exercises validated", icon: Target },
  { key: "saving_program", label: "Saving program", icon: Dumbbell },
]

const selectClass =
  "flex h-9 w-full rounded-md border border-input bg-background px-3 py-1 text-sm shadow-xs transition-colors placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"

/** aiGenerationRequestSchema caps pool_exercise_ids at 200. */
const MAX_POOL = 200

const STEPS = [
  { label: "Client", number: 1 },
  { label: "Goals", number: 2 },
  { label: "Settings", number: 3 },
] as const

const stepVariants = {
  enter: (dir: number) => ({ x: dir > 0 ? 40 : -40, opacity: 0 }),
  center: { x: 0, opacity: 1 },
  exit: (dir: number) => ({ x: dir > 0 ? -40 : 40, opacity: 0 }),
}

/**
 * Make validation issue messages more human-readable:
 * - "w3d2s4" → "Week 3, Day 2, Exercise 4"
 * - "leg_curl_machine" → "Leg Curl Machine"
 */
function formatIssueMessage(message: string): string {
  let formatted = message.replace(
    /\b(?:slot\s+)?w(\d+)d(\d+)s(\d+)\b/gi,
    (_match, week, day, slot) => `Week ${week}, Day ${day}, Exercise ${slot}`,
  )
  formatted = formatted.replace(
    /\b(?:requires\s+)(\w+(?:_\w+)+)\b/g,
    (_match, name: string) =>
      `requires ${name
        .split("_")
        .map((w: string) => w.charAt(0).toUpperCase() + w.slice(1))
        .join(" ")}`,
  )
  return formatted
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function SummaryField({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="text-sm font-medium">{value}</p>
    </div>
  )
}

// ─── Component ───────────────────────────────────────────────────────────────

interface AiGenerateDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
}

interface GenerationResult {
  program_id: string
  validation: {
    pass: boolean
    issues: Array<{ type: string; category: string; message: string }>
    summary: string
  }
  token_usage: {
    agent1: number
    agent2: number
    agent3: number
    agent4: number
    total: number
  }
  duration_ms: number
  retries: number
}

export function AiGenerateDialog({ open, onOpenChange }: AiGenerateDialogProps) {
  const router = useRouter()
  const dialogRef = useRef<HTMLDivElement>(null)
  const [clients, setClients] = useState<User[]>([])
  const [loadingClients, setLoadingClients] = useState(false)

  // Wizard state
  const [step, setStep] = useState(0)
  const [direction, setDirection] = useState(1)

  // Form state
  const [clientId, setClientId] = useState("")
  const [goals, setGoals] = useState<string[]>([])
  const [durationWeeks, setDurationWeeks] = useState(4)
  const [sessionsPerWeek, setSessionsPerWeek] = useState(3)
  const [sessionMinutes, setSessionMinutes] = useState(60)
  const [splitType, setSplitType] = useState("")
  const [periodization, setPeriodization] = useState("")
  const [additionalInstructions, setAdditionalInstructions] = useState("")
  const [ignoreProfile, setIgnoreProfile] = useState(false)
  const [selectedTier, setSelectedTier] = useState<string>("generalize")
  const [audience, setAudience] = useState<"private" | "public">("private")
  const [priceDollars, setPriceDollars] = useState("")
  const [notifyWhenDone, setNotifyWhenDone] = useState(true)
  const { addJob } = useAiJobsDock()

  // Exercise pool and blocked list — the same panels as the program builder. Blocks are
  // stored server-side and the generator already honours them; the pool goes in the request.
  const [sidePanel, setSidePanel] = useState<"pool" | "blocked" | null>(null)
  const [allExercises, setAllExercises] = useState<Exercise[]>([])
  const [poolExercises, setPoolExercises] = useState<Exercise[]>([])
  const [strictPool, setStrictPool] = useState(false)
  // Pool exercises that come back on a schedule, by exercise id: every 1-4 weeks from week 1.
  const [staples, setStaples] = useState<Record<string, number>>({})
  const stapleCount = poolExercises.filter((e) => staples[e.id]).length

  useEffect(() => {
    if (!sidePanel || allExercises.length > 0) return
    fetch("/api/admin/exercises")
      .then((r) => (r.ok ? r.json() : Promise.reject()))
      .then((data: Exercise[]) => setAllExercises(data))
      .catch(() => toast.error("Couldn't load the exercise library"))
  }, [sidePanel, allExercises.length])

  // Profile state
  const [profileSummary, setProfileSummary] = useState<ProfileSummary | null>(null)
  const [profileStatus, setProfileStatus] = useState<"idle" | "loading" | "found" | "not_found">("idle")
  const [summaryExpanded, setSummaryExpanded] = useState(false)

  // Generation state
  const [isGenerating, setIsGenerating] = useState(false)
  const [isCancelling, setIsCancelling] = useState(false)
  const [activeJobId, setActiveJobId] = useState<string | null>(null)
  const [progressStep, setProgressStep] = useState(0)
  const [progressDetail, setProgressDetail] = useState<string | null>(null)
  const [elapsedSeconds, setElapsedSeconds] = useState(0)
  const timerRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const staleCheckRef = useRef<ReturnType<typeof setInterval> | null>(null)
  const lastRtdbUpdateRef = useRef<number>(Date.now())
  const [result, setResult] = useState<GenerationResult | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [showAssign, setShowAssign] = useState(false)
  const unsubRef = useRef<(() => void) | null>(null)

  // Tour
  const stepRef = useRef(step)
  stepRef.current = step

  const tourGoToStep = useCallback((target: number) => {
    setDirection(target > stepRef.current ? 1 : -1)
    setStep(target)
  }, [])

  const tourSteps = useMemo(() => getAiGenerateTourSteps(tourGoToStep), [tourGoToStep])

  const tour = useFormTour({ steps: tourSteps, scrollContainerRef: dialogRef })

  // ─── Data fetching ────────────────────────────────────────────────────────

  const fetchClients = useCallback(async () => {
    setLoadingClients(true)
    try {
      const response = await fetch("/api/admin/users?role=client")
      if (response.ok) {
        const data = await response.json()
        setClients(data.users ?? data ?? [])
      }
    } catch {
      // Silently fail
    } finally {
      setLoadingClients(false)
    }
  }, [])

  useEffect(() => {
    if (open) fetchClients()
  }, [open, fetchClients])

  // Fetch profile when client is selected
  useEffect(() => {
    if (!clientId) {
      setProfileSummary(null)
      setProfileStatus("idle")
      setSummaryExpanded(false)
      return
    }

    let cancelled = false

    async function fetchProfile() {
      setProfileStatus("loading")
      setProfileSummary(null)
      try {
        const response = await fetch(`/api/admin/questionnaires/${clientId}`)
        if (cancelled) return

        if (!response.ok) {
          setProfileStatus("not_found")
          return
        }

        const data = (await response.json()) as { profile: ClientProfile }
        if (cancelled) return

        const summary = parseProfileSummary(data.profile)

        if (!hasQuestionnaireData(data.profile)) {
          setProfileStatus("not_found")
          setProfileSummary(summary)
          return
        }

        setProfileSummary(summary)
        setProfileStatus("found")
        setSummaryExpanded(true)

        if (summary.goals.length > 0) setGoals(summary.goals)
        if (summary.preferredTrainingDays !== null) setSessionsPerWeek(summary.preferredTrainingDays)
        if (summary.preferredSessionMinutes !== null) setSessionMinutes(summary.preferredSessionMinutes)
      } catch {
        if (!cancelled) setProfileStatus("not_found")
      }
    }

    fetchProfile()
    return () => {
      cancelled = true
    }
  }, [clientId])

  useEffect(() => {
    return () => {
      stopListening()
      if (timerRef.current) {
        clearInterval(timerRef.current)
        timerRef.current = null
      }
    }
  }, [])

  // ─── Navigation ───────────────────────────────────────────────────────────

  function validateStep(s: number): boolean {
    if (s === 0) {
      if (clientId && profileStatus === "loading") {
        toast.error("Still loading questionnaire...")
        return false
      }
    }
    if (s === 1) {
      if (goals.length === 0) {
        toast.error("Please select at least one goal")
        return false
      }
      if (!durationWeeks || durationWeeks < 1) {
        toast.error("Duration must be at least 1 week")
        return false
      }
      if (!sessionsPerWeek || sessionsPerWeek < 1) {
        toast.error("Sessions per week must be at least 1")
        return false
      }
    }
    return true
  }

  function scrollToTop() {
    dialogRef.current?.scrollTo({ top: 0 })
  }

  function handleNext() {
    if (!validateStep(step)) return
    setDirection(1)
    setStep((s) => Math.min(s + 1, 2))
    scrollToTop()
  }

  function handleBack() {
    setDirection(-1)
    setStep((s) => Math.max(s - 1, 0))
    scrollToTop()
  }

  function goToStep(target: number) {
    if (target >= step) return
    setDirection(-1)
    setStep(target)
    scrollToTop()
  }

  // ─── Form helpers ─────────────────────────────────────────────────────────

  function resetForm() {
    stopListening()
    setStep(0)
    setDirection(1)
    setClientId("")
    setGoals([])
    setDurationWeeks(4)
    setSessionsPerWeek(3)
    setSessionMinutes(60)
    setSplitType("")
    setPeriodization("")
    setAdditionalInstructions("")
    setSidePanel(null)
    setPoolExercises([])
    setStrictPool(false)
    setStaples({})
    setIgnoreProfile(false)
    setSelectedTier("generalize")
    setAudience("private")
    setPriceDollars("")
    setProfileSummary(null)
    setProfileStatus("idle")
    setSummaryExpanded(false)
    setResult(null)
    setError(null)
    setShowAssign(false)
    setIsGenerating(false)
    setIsCancelling(false)
    setActiveJobId(null)
    setProgressStep(0)
    setProgressDetail(null)
    setElapsedSeconds(0)
    if (timerRef.current) {
      clearInterval(timerRef.current)
      timerRef.current = null
    }
    tour.close()
  }

  function handleOpenChange(newOpen: boolean) {
    if (!newOpen && !isGenerating) resetForm()
    if (!isGenerating) onOpenChange(newOpen)
  }

  async function handleCancel() {
    if (!activeJobId || isCancelling) return
    setIsCancelling(true)
    try {
      const res = await fetch("/api/admin/programs/generate/cancel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jobId: activeJobId }),
      })
      if (res.ok) {
        stopListening()
        if (timerRef.current) {
          clearInterval(timerRef.current)
          timerRef.current = null
        }
        setIsGenerating(false)
        setError(null)
        toast.info("Program generation cancelled")
        resetForm()
      } else {
        const data = await res.json()
        toast.error(data.error || "Failed to cancel")
      }
    } catch {
      toast.error("Failed to cancel generation")
    } finally {
      setIsCancelling(false)
    }
  }

  function toggleGoal(goal: string) {
    setGoals((prev) => (prev.includes(goal) ? prev.filter((g) => g !== goal) : [...prev, goal]))
  }

  const jobUnsubRef = useRef<(() => void) | null>(null)

  function stopListening() {
    if (jobUnsubRef.current) {
      jobUnsubRef.current()
      jobUnsubRef.current = null
    }
    if (unsubRef.current) {
      unsubRef.current()
      unsubRef.current = null
    }
    if (staleCheckRef.current) {
      clearInterval(staleCheckRef.current)
      staleCheckRef.current = null
    }
  }

  /** Firebase RTDB drops empty arrays, so issues/summary may be undefined after round-trip */
  function safeValidation(v: unknown): {
    pass: boolean
    issues: { type: string; category: string; message: string }[]
    summary: string
  } {
    const fallback = {
      pass: true,
      issues: [] as { type: string; category: string; message: string }[],
      summary: "Program generated successfully.",
    }
    if (!v || typeof v !== "object") return fallback
    const obj = v as Record<string, unknown>
    return {
      pass: typeof obj.pass === "boolean" ? obj.pass : true,
      issues: Array.isArray(obj.issues)
        ? obj.issues.map((i: Record<string, unknown>) => ({
            type: String(i.type ?? "warning"),
            category: String(i.category ?? "unknown"),
            message: String(i.message ?? ""),
          }))
        : [],
      summary: typeof obj.summary === "string" ? obj.summary : fallback.summary,
    }
  }

  function mapProgressToStep(progress?: JobSnapshot["progress"]): { step: number; detail: string | null } {
    if (!progress) return { step: 0, detail: null }
    const idx = GENERATION_STEPS.findIndex((s) => s.key === progress.status)
    return { step: idx >= 0 ? idx + 1 : (progress.current_step ?? 0), detail: progress.detail ?? null }
  }

  // ─── Submit ───────────────────────────────────────────────────────────────

  async function handleSubmit() {
    if (goals.length === 0) {
      toast.error("Please select at least one goal")
      return
    }
    if (poolExercises.length > MAX_POOL) {
      toast.error(`The exercise pool can hold up to ${MAX_POOL} exercises. Remove some and try again.`)
      return
    }

    setIsGenerating(true)
    setError(null)
    setResult(null)
    setProgressStep(0)

    try {
      const body: Record<string, unknown> = {
        client_id: clientId || null,
        goals,
        duration_weeks: durationWeeks,
        sessions_per_week: sessionsPerWeek,
        session_minutes: sessionMinutes,
      }

      body.is_public = audience === "public"
      body.tier = selectedTier
      if (priceDollars) {
        const cents = Math.round(parseFloat(priceDollars) * 100)
        if (cents > 0) body.price_cents = cents
      }
      if (splitType) body.split_type = splitType
      if (periodization) body.periodization = periodization
      if (additionalInstructions.trim()) {
        body.additional_instructions = additionalInstructions.trim()
      }
      if (ignoreProfile) body.ignore_profile = true
      if (poolExercises.length > 0) {
        body.pool_exercise_ids = poolExercises.map((e) => e.id)
        body.pool_mode = strictPool ? "strict" : "preferred"
        // Only exercises still in the pool: removing one from the pool drops its staple.
        const stapleList = poolExercises
          .filter((e) => staples[e.id])
          .map((e) => ({ exercise_id: e.id, every_weeks: staples[e.id] }))
        if (stapleList.length > 0) body.staple_exercises = stapleList
      }
      if (profileSummary && profileSummary.availableEquipment.length > 0 && !ignoreProfile) {
        body.equipment_override = profileSummary.availableEquipment
      }
      if (notifyWhenDone) {
        body.notify_email = COACH_EMAIL
      }

      const response = await fetch("/api/admin/programs/generate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      })

      const data = await response.json().catch(() => ({}))

      if (!response.ok) {
        const { message, fieldErrors } = summarizeApiError(response, data, "Failed to generate program")
        // Name the field: a bare "Invalid request data" leaves the coach nothing to fix.
        throw new Error(formatFieldErrorList(fieldErrors)[0] ?? message)
      }

      if (response.status === 202 && data.jobId) {
        // Store jobId for cancellation
        setActiveJobId(data.jobId)
        // Push to the floating dock so the admin can close this dialog and
        // keep working; the dialog still shows full step-by-step if they
        // want to stay here, but they don't have to.
        addJob({
          jobId: data.jobId,
          kind: "full_program",
          label: `Full program${clientId ? " · client" : ""}`,
        })
        // Start elapsed timer
        setElapsedSeconds(0)
        timerRef.current = setInterval(() => setElapsedSeconds((s) => s + 1), 1000)

        lastRtdbUpdateRef.current = Date.now()

        const stopTimer = () => {
          if (timerRef.current) {
            clearInterval(timerRef.current)
            timerRef.current = null
          }
        }

        // Stale check: if no RTDB update for 2 minutes, poll Firestore API
        staleCheckRef.current = setInterval(async () => {
          const staleSec = (Date.now() - lastRtdbUpdateRef.current) / 1000
          if (staleSec < 120) return
          try {
            const res = await fetch(`/api/ai-jobs/${data.jobId}`)
            if (!res.ok) return
            const jobStatus = await res.json()
            if (jobStatus.status === "completed" && jobStatus.result) {
              stopListening()
              stopTimer()
              setResult({
                program_id: jobStatus.result.program_id,
                validation: safeValidation(jobStatus.result.validation),
                token_usage: jobStatus.result.token_usage ?? { agent1: 0, agent2: 0, agent3: 0, agent4: 0, total: 0 },
                duration_ms: jobStatus.result.duration_ms ?? 0,
                retries: jobStatus.result.retries ?? 0,
              })
              setIsGenerating(false)
              toast.success("Program generated successfully!")
              router.refresh()
            } else if (jobStatus.status === "failed") {
              stopListening()
              stopTimer()
              setError(
                jobStatus.error || "Program generation failed — the server may have timed out. Please try again.",
              )
              setIsGenerating(false)
              toast.error("Program generation failed")
            } else if (staleSec >= 1800) {
              // The job runs on Cloud Tasks: a 25-minute budget, after which the server marks it failed
              // itself, and a 30-minute platform ceiling. Progress only arrives when a whole step ends, and
              // the architect alone took 8 minutes for a 12-week program (2026-12-21), so the old 10-minute
              // cut-off told the coach "stopped responding" about a run that was still working.
              stopListening()
              stopTimer()
              setError("Program generation timed out. The server stopped responding. Please try again.")
              setIsGenerating(false)
              toast.error("Generation timed out")
            }
          } catch {
            // Polling failed, will retry next interval
          }
        }, 15000)

        jobUnsubRef.current = subscribeToJob(
          data.jobId,
          (jobData) => {
            lastRtdbUpdateRef.current = Date.now()

            // Update step progress from orchestrator
            if (jobData.progress) {
              const { step, detail } = mapProgressToStep(jobData.progress)
              setProgressStep(step)
              setProgressDetail(detail)
            }

            if (jobData.status === "completed" && jobData.result) {
              stopListening()
              stopTimer()
              const jobResult = jobData.result as {
                program_id: string
                validation?: unknown
                token_usage?: { agent1: number; agent2: number; agent3: number; agent4: number; total: number }
                duration_ms?: number
                retries?: number
              }
              setResult({
                program_id: jobResult.program_id,
                validation: safeValidation(jobResult.validation),
                token_usage: jobResult.token_usage ?? { agent1: 0, agent2: 0, agent3: 0, agent4: 0, total: 0 },
                duration_ms: jobResult.duration_ms ?? 0,
                retries: jobResult.retries ?? 0,
              })
              setIsGenerating(false)
              toast.success("Program generated successfully!")
              router.refresh()
            } else if (jobData.status === "failed") {
              stopListening()
              stopTimer()
              setError(jobData.error || "Program generation failed")
              setIsGenerating(false)
              toast.error("Program generation failed")
            } else if (jobData.status === "cancelled") {
              stopListening()
              stopTimer()
              setIsGenerating(false)
              toast.info("Program generation cancelled")
            }
          },
          (err) => {
            console.error("[AiGenerateDialog] job listener error:", err)
            stopListening()
            stopTimer()
            setError("Lost connection to generation updates")
            setIsGenerating(false)
            toast.error("Connection lost")
          },
        )
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : "An unexpected error occurred"
      setError(message)
      setIsGenerating(false)
      toast.error("Program generation failed")
      stopListening()
    }
  }

  // ─── Rendering ────────────────────────────────────────────────────────────

  // Success — assign step
  if (result && showAssign) {
    return (
      <AssignProgramDialog
        open={open}
        onOpenChange={(o) => {
          if (!o) {
            setShowAssign(false)
            handleOpenChange(false)
          }
        }}
        programId={result.program_id}
        priceCents={priceDollars ? Math.round(parseFloat(priceDollars) * 100) : null}
        clients={clients as User[]}
        assignedUserIds={[]}
      />
    )
  }

  // Success result view
  if (result) {
    const warningCount = result.validation.issues.filter((i) => i.type === "warning").length
    const errorCount = result.validation.issues.filter((i) => i.type === "error").length

    return (
      <Dialog open={open} onOpenChange={handleOpenChange}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle className="flex items-center gap-2">
              <CheckCircle2 className="size-5 text-success" />
              Program Generated
            </DialogTitle>
            <DialogDescription>{result.validation.summary}</DialogDescription>
          </DialogHeader>

          <div className="space-y-4">
            <div className="flex items-center gap-2 flex-wrap">
              {result.validation.pass ? (
                <Badge className="bg-success/10 text-success border-success/20">Validation Passed</Badge>
              ) : (
                <Badge variant="destructive">Validation Failed</Badge>
              )}
              {warningCount > 0 && (
                <Badge variant="outline" className="gap-1">
                  <AlertTriangle className="size-3" />
                  {warningCount} warning{warningCount !== 1 ? "s" : ""}
                </Badge>
              )}
              {errorCount > 0 && (
                <Badge variant="destructive" className="gap-1">
                  <XCircle className="size-3" />
                  {errorCount} error{errorCount !== 1 ? "s" : ""}
                </Badge>
              )}
            </div>

            {result.validation.issues.length > 0 && (
              <div className="rounded-lg border border-border p-3 space-y-2 max-h-40 overflow-y-auto">
                {result.validation.issues.map((issue, idx) => (
                  <div key={idx} className="flex items-start gap-2 text-sm">
                    {issue.type === "error" ? (
                      <XCircle className="size-4 text-destructive shrink-0 mt-0.5" />
                    ) : (
                      <AlertTriangle className="size-4 text-warning shrink-0 mt-0.5" />
                    )}
                    <span className="text-muted-foreground">{formatIssueMessage(issue.message)}</span>
                  </div>
                ))}
              </div>
            )}

            <div className="grid grid-cols-3 gap-3 text-center">
              <div className="rounded-lg bg-surface/50 border border-border p-3">
                <div className="text-xs text-muted-foreground">Tokens Used</div>
                <div className="text-sm font-medium font-heading">{result.token_usage.total.toLocaleString()}</div>
              </div>
              <div className="rounded-lg bg-surface/50 border border-border p-3">
                <div className="text-xs text-muted-foreground">Duration</div>
                <div className="text-sm font-medium font-heading">{Math.round(result.duration_ms / 1000)}s</div>
              </div>
              <div className="rounded-lg bg-surface/50 border border-border p-3">
                <div className="text-xs text-muted-foreground">Retries</div>
                <div className="text-sm font-medium font-heading">{result.retries}</div>
              </div>
            </div>
          </div>

          <DialogFooter>
            <Button variant="outline" onClick={() => handleOpenChange(false)}>
              Close
            </Button>
            <Button variant="outline" onClick={() => setShowAssign(true)}>
              <UserPlus className="size-4" />
              Assign to Clients
            </Button>
            <Link href={`/admin/programs/${result.program_id}`}>
              <Button>View Program</Button>
            </Link>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    )
  }

  // Loading / generating view
  if (isGenerating) {
    const progressPercent = Math.round((progressStep / GENERATION_STEPS.length) * 100)
    const minutes = Math.floor(elapsedSeconds / 60)
    const seconds = elapsedSeconds % 60
    const timeDisplay = minutes > 0 ? `${minutes}m ${seconds.toString().padStart(2, "0")}s` : `${seconds}s`

    return (
      <Dialog open={open} onOpenChange={handleOpenChange}>
        <DialogContent className="sm:max-w-md">
          <div className="flex flex-col py-6 space-y-5">
            {/* Header */}
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <div className="size-9 rounded-full bg-primary/10 flex items-center justify-center">
                  <Sparkles className="size-4 text-primary animate-pulse" />
                </div>
                <div>
                  <h3 className="font-heading font-semibold text-sm text-foreground">Generating Program</h3>
                  <p className="text-xs text-muted-foreground">
                    Step {progressStep} of {GENERATION_STEPS.length}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-1.5 text-xs text-muted-foreground tabular-nums">
                <Clock className="size-3" />
                {timeDisplay}
              </div>
            </div>

            {/* Progress bar */}
            <div className="space-y-1.5">
              <div className="h-2 w-full rounded-full bg-muted overflow-hidden">
                <motion.div
                  className="h-full rounded-full bg-primary"
                  initial={{ width: 0 }}
                  animate={{ width: `${progressPercent}%` }}
                  transition={{ duration: 0.5, ease: "easeOut" }}
                />
              </div>
              <div className="flex items-center justify-between">
                <p className="text-xs text-muted-foreground">{progressPercent}%</p>
                {progressDetail && (
                  <p className="text-xs text-muted-foreground truncate max-w-[70%] text-right">{progressDetail}</p>
                )}
              </div>
            </div>

            {/* Step checklist */}
            <div className="space-y-1">
              {GENERATION_STEPS.map((s, idx) => {
                const stepNum = idx + 1
                const isComplete = progressStep > stepNum
                const isActive = progressStep === stepNum
                const isPending = progressStep < stepNum
                const StepIcon = s.icon

                return (
                  <div
                    key={s.key}
                    className={cn(
                      "flex items-center gap-2.5 rounded-md px-2.5 py-1.5 text-sm transition-colors",
                      isActive && "bg-primary/5",
                      isPending && "opacity-40",
                    )}
                  >
                    {isComplete ? (
                      <CheckCircle2 className="size-4 text-primary shrink-0" />
                    ) : isActive ? (
                      <Loader2 className="size-4 text-primary animate-spin shrink-0" />
                    ) : (
                      <div className="size-4 rounded-full border border-muted-foreground/30 shrink-0" />
                    )}
                    <span
                      className={cn(
                        "text-sm",
                        isComplete && "text-muted-foreground",
                        isActive && "text-foreground font-medium",
                        isPending && "text-muted-foreground",
                      )}
                    >
                      {s.label}
                    </span>
                    {isActive && <StepIcon className="size-3.5 text-primary/60 ml-auto shrink-0" />}
                  </div>
                )
              })}
            </div>

            {/* Cancel button */}
            <Button
              variant="outline"
              size="sm"
              onClick={handleCancel}
              disabled={isCancelling}
              className="w-full text-muted-foreground hover:text-destructive hover:border-destructive/30"
            >
              {isCancelling ? (
                <Loader2 className="size-3.5 mr-1.5 animate-spin" />
              ) : (
                <XCircle className="size-3.5 mr-1.5" />
              )}
              {isCancelling ? "Cancelling..." : "Cancel Generation"}
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    )
  }

  // ─── Wizard form ──────────────────────────────────────────────────────────

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent
        ref={dialogRef}
        className={cn(
          "max-h-[90vh] overflow-y-auto overflow-x-hidden",
          step === 2 && sidePanel ? "sm:max-w-4xl" : "sm:max-w-lg",
          tour.isActive && "pb-48",
        )}
      >
        {/* Header */}
        <div className="space-y-3">
          <div className="flex items-center gap-1.5">
            <DialogTitle className="flex items-center gap-2 text-lg font-heading font-semibold text-foreground">
              <Sparkles className="size-5 text-accent" />
              AI Program Generator
            </DialogTitle>
            <TourButton onClick={tour.start} />
          </div>

          {/* Step indicator */}
          <div className="flex items-center gap-2">
            {STEPS.map((s, idx) => (
              <button
                key={s.label}
                type="button"
                onClick={() => goToStep(idx)}
                disabled={idx > step}
                className={cn(
                  "flex items-center gap-1.5 rounded-full px-3 py-1.5 text-xs font-medium transition-colors",
                  idx === step
                    ? "bg-primary text-primary-foreground"
                    : idx < step
                      ? "bg-primary/10 text-primary cursor-pointer hover:bg-primary/20"
                      : "bg-muted text-muted-foreground cursor-default",
                )}
              >
                <span
                  className={cn(
                    "flex items-center justify-center size-4 rounded-full text-[10px] font-bold",
                    idx === step
                      ? "bg-primary-foreground/20 text-primary-foreground"
                      : idx < step
                        ? "bg-primary/20 text-primary"
                        : "bg-muted-foreground/20 text-muted-foreground",
                  )}
                >
                  {idx < step ? "\u2713" : s.number}
                </span>
                {s.label}
              </button>
            ))}
          </div>
        </div>

        {/* Step content (and, on the last step, the pool or blocked panel beside it) */}
        <div className="flex min-h-[360px] items-start gap-4">
          <div className="min-w-0 flex-1">
            <AnimatePresence mode="wait" custom={direction}>
              <motion.div
                key={step}
                custom={direction}
                variants={stepVariants}
                initial="enter"
                animate="center"
                exit="exit"
                transition={{ duration: 0.2, ease: "easeInOut" }}
              >
                {step === 0 && (
                  <Step1Client
                    clients={clients}
                    loadingClients={loadingClients}
                    clientId={clientId}
                    setClientId={setClientId}
                    profileStatus={profileStatus}
                    profileSummary={profileSummary}
                    summaryExpanded={summaryExpanded}
                    setSummaryExpanded={setSummaryExpanded}
                    ignoreProfile={ignoreProfile}
                    onIgnoreProfileChange={(v) => {
                      setIgnoreProfile(v)
                      if (v) {
                        // Reset auto-filled values when ignoring profile
                        setGoals([])
                        setSessionsPerWeek(3)
                        setSessionMinutes(60)
                        setSummaryExpanded(false)
                      } else if (profileSummary) {
                        // Re-apply profile values when toggling back
                        if (profileSummary.goals.length > 0) setGoals(profileSummary.goals)
                        if (profileSummary.preferredTrainingDays !== null)
                          setSessionsPerWeek(profileSummary.preferredTrainingDays)
                        if (profileSummary.preferredSessionMinutes !== null)
                          setSessionMinutes(profileSummary.preferredSessionMinutes)
                        setSummaryExpanded(true)
                      }
                    }}
                  />
                )}
                {step === 1 && (
                  <Step2GoalsSchedule
                    goals={goals}
                    toggleGoal={toggleGoal}
                    profileStatus={profileStatus}
                    profileSummary={profileSummary}
                    durationWeeks={durationWeeks}
                    setDurationWeeks={setDurationWeeks}
                    sessionsPerWeek={sessionsPerWeek}
                    setSessionsPerWeek={setSessionsPerWeek}
                    sessionMinutes={sessionMinutes}
                    setSessionMinutes={setSessionMinutes}
                  />
                )}
                {step === 2 && (
                  <Step3Settings
                    splitType={splitType}
                    setSplitType={setSplitType}
                    periodization={periodization}
                    setPeriodization={setPeriodization}
                    selectedTier={selectedTier}
                    setSelectedTier={setSelectedTier}
                    audience={audience}
                    setAudience={setAudience}
                    priceDollars={priceDollars}
                    setPriceDollars={setPriceDollars}
                    additionalInstructions={additionalInstructions}
                    setAdditionalInstructions={setAdditionalInstructions}
                    ignoreProfile={ignoreProfile}
                    hasClient={!!clientId}
                    error={error}
                  />
                )}
                {step === 2 && (
                  <div className="mt-4 space-y-2">
                    <Label>Exercises</Label>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        type="button"
                        size="sm"
                        variant={sidePanel === "pool" ? "default" : "outline"}
                        className="gap-1.5"
                        onClick={() => setSidePanel((p) => (p === "pool" ? null : "pool"))}
                      >
                        <Layers className="size-3.5" />
                        Exercise Pool
                        {poolExercises.length > 0 && (
                          <span className="rounded-full bg-primary/10 px-1.5 text-[10px] font-medium">
                            {poolExercises.length}
                          </span>
                        )}
                      </Button>
                      <Button
                        type="button"
                        size="sm"
                        variant={sidePanel === "blocked" ? "default" : "outline"}
                        className="gap-1.5"
                        onClick={() => setSidePanel((p) => (p === "blocked" ? null : "blocked"))}
                      >
                        <Ban className="size-3.5" />
                        Blocked
                      </Button>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      Blocked exercises are never used{clientId ? " for this client" : ""}. Exercises in the pool are
                      picked first.
                    </p>
                    {poolExercises.length > 0 && (
                      <div className="flex items-center justify-between rounded-lg border p-3">
                        <div className="space-y-0.5">
                          <Label htmlFor="ai-strict-pool" className="cursor-pointer text-sm font-medium">
                            Only use the pool
                          </Label>
                          <p className="text-[11px] text-muted-foreground">
                            {strictPool
                              ? `The AI uses only these ${poolExercises.length} exercises.`
                              : "Off: the AI fills any gaps from the full library."}
                          </p>
                        </div>
                        <Switch id="ai-strict-pool" checked={strictPool} onCheckedChange={setStrictPool} />
                      </div>
                    )}
                    {poolExercises.length > 0 && (
                      <div className="space-y-2 rounded-lg border p-3">
                        <div className="space-y-0.5">
                          <p className="text-sm font-medium">Staple exercises</p>
                          <p className="text-[11px] text-muted-foreground">
                            A staple comes back on a schedule so you can track the client&apos;s progress on it. Every 3
                            weeks means weeks 1, 4, 7 and 10. Up to {MAX_STAPLES}.
                          </p>
                        </div>
                        <ul className="max-h-48 divide-y overflow-y-auto">
                          {poolExercises.map((e) => (
                            <li key={e.id} className="flex items-center justify-between gap-3 py-1.5">
                              <span className="truncate text-sm">{e.name}</span>
                              <select
                                aria-label={`How often ${e.name} comes back`}
                                value={staples[e.id] ?? 0}
                                onChange={(ev) => {
                                  const every = Number(ev.target.value)
                                  setStaples((prev) => {
                                    const next = { ...prev }
                                    if (every) next[e.id] = every
                                    else delete next[e.id]
                                    return next
                                  })
                                }}
                                className="h-8 shrink-0 rounded-md border border-input bg-background px-2 text-xs"
                              >
                                <option value={0}>Not a staple</option>
                                {[1, 2, 3, 4].map((n) => (
                                  <option key={n} value={n} disabled={!staples[e.id] && stapleCount >= MAX_STAPLES}>
                                    {n === 1 ? "Every week" : `Every ${n} weeks`}
                                  </option>
                                ))}
                              </select>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </div>
                )}
              </motion.div>
            </AnimatePresence>
          </div>
          {step === 2 && sidePanel === "pool" && (
            <ExercisePool
              allExercises={allExercises}
              poolExercises={poolExercises}
              onPoolChange={setPoolExercises}
              onClose={() => setSidePanel(null)}
              hint="The AI picks these exercises first."
            />
          )}
          {step === 2 && sidePanel === "blocked" && (
            <BlockedExercisePanel
              allExercises={allExercises}
              clientId={clientId || undefined}
              clientName={(() => {
                const c = clients.find((x) => x.id === clientId)
                return c ? `${c.first_name} ${c.last_name}`.trim() : undefined
              })()}
              onClose={() => setSidePanel(null)}
            />
          )}
        </div>

        {/* Field guide tour */}
        <FormTour {...tour} />

        {/* Email-when-done toggle — shown on the final step so the admin
            sees it right before kicking off a multi-minute generation. */}
        {step === 2 && !isGenerating ? (
          <div className="px-1">
            <NotifyWhenDoneToggle checked={notifyWhenDone} onChange={setNotifyWhenDone} disabled={isGenerating} />
          </div>
        ) : null}

        {/* Footer */}
        <DialogFooter>
          {step > 0 ? (
            <Button type="button" variant="outline" onClick={handleBack}>
              <ChevronLeft className="size-4" />
              Back
            </Button>
          ) : (
            <Button type="button" variant="outline" onClick={() => handleOpenChange(false)}>
              Cancel
            </Button>
          )}

          {step < 2 ? (
            <Button type="button" onClick={handleNext}>
              Next
              <ChevronRight className="size-4" />
            </Button>
          ) : (
            <Button
              type="button"
              onClick={handleSubmit}
              disabled={goals.length === 0 || additionalInstructions.length > MAX_COACH_INSTRUCTIONS}
            >
              <Sparkles className="size-4" />
              Generate Program
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

// ─── Step 1: Client ──────────────────────────────────────────────────────────

/** Names the program the generator will build on (functions/src/ai/previous-program.ts reads the same row). */
function PreviousProgramNote({ clientId }: { clientId: string }) {
  const [program, setProgram] = useState<{ name: string; start_date: string } | null>(null)
  useEffect(() => {
    let cancelled = false
    setProgram(null)
    fetch(`/api/admin/clients/${clientId}/previous-program`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!cancelled) setProgram(data?.program ?? null)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [clientId])
  if (!program) return null
  const started = new Date(`${program.start_date}T00:00:00`).toLocaleDateString(undefined, {
    day: "numeric",
    month: "short",
    year: "numeric",
  })
  return (
    <div className="rounded-lg border border-border bg-surface/50 p-3 flex items-start gap-2">
      <Layers className="size-4 text-primary shrink-0 mt-0.5" />
      <div>
        <p className="text-sm font-medium text-foreground">
          Follows on from &ldquo;{program.name}&rdquo; <span className="font-normal text-muted-foreground">(started {started})</span>
        </p>
        <p className="text-xs text-muted-foreground">
          The AI reads what that program worked on and builds on it, without copying its exercises.
        </p>
      </div>
    </div>
  )
}

/** Names the client's own quiz result the generator will use (the generate route reads the same one). */
function SelfAssessmentNote({ clientId }: { clientId: string }) {
  const [result, setResult] = useState<{ quizName: string; completedAt: string } | null>(null)
  useEffect(() => {
    let cancelled = false
    setResult(null)
    fetch(`/api/admin/clients/${clientId}/self-assessment`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data) => {
        if (!cancelled) setResult(data?.result ?? null)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [clientId])
  if (!result) return null
  // UTC, like the Performance card and the date the AI is given.
  const taken = new Date(result.completedAt).toLocaleDateString("en-US", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "UTC",
  })
  return (
    <div className="rounded-lg border border-border bg-surface/50 p-3 flex items-start gap-2">
      <ClipboardCheck className="size-4 text-primary shrink-0 mt-0.5" />
      <div>
        <p className="text-sm font-medium text-foreground">
          Uses their &ldquo;{result.quizName}&rdquo; self-assessment{" "}
          <span className="font-normal text-muted-foreground">(taken {taken})</span>
        </p>
        <p className="text-xs text-muted-foreground">
          The AI works on the weak areas and side-to-side differences the client reported. It never overrides your
          instructions or their injuries.
        </p>
      </div>
    </div>
  )
}

function Step1Client({
  clients,
  loadingClients,
  clientId,
  setClientId,
  profileStatus,
  profileSummary,
  summaryExpanded,
  setSummaryExpanded,
  ignoreProfile,
  onIgnoreProfileChange,
}: {
  clients: User[]
  loadingClients: boolean
  clientId: string
  setClientId: (v: string) => void
  profileStatus: "idle" | "loading" | "found" | "not_found"
  profileSummary: ProfileSummary | null
  summaryExpanded: boolean
  setSummaryExpanded: React.Dispatch<React.SetStateAction<boolean>>
  ignoreProfile: boolean
  onIgnoreProfileChange: (v: boolean) => void
}) {
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        Optionally select a client to personalize the program with their questionnaire data, or skip to create a generic
        program.
      </p>

      {/* Client select */}
      <div className="space-y-2">
        <Label htmlFor="ai-client">Client (optional)</Label>
        <select
          id="ai-client"
          value={clientId}
          onChange={(e) => setClientId(e.target.value)}
          disabled={loadingClients}
          className={selectClass}
        >
          <option value="">{loadingClients ? "Loading clients..." : "No client (generic program)"}</option>
          {clients.map((client) => (
            <option key={client.id} value={client.id}>
              {client.first_name} {client.last_name} ({client.email})
            </option>
          ))}
        </select>
      </div>

      {/* Profile status banners */}
      {profileStatus === "loading" && (
        <div className="rounded-lg bg-surface/50 border border-border p-3 flex items-center gap-2">
          <Loader2 className="size-4 text-muted-foreground animate-spin" />
          <p className="text-sm text-muted-foreground">Loading questionnaire data...</p>
        </div>
      )}

      {profileStatus === "not_found" && (
        <div className="rounded-lg bg-warning/10 border border-warning/20 p-3 flex items-start gap-2">
          <AlertTriangle className="size-4 text-warning shrink-0 mt-0.5" />
          <div>
            <p className="text-sm font-medium text-warning">No questionnaire data</p>
            <p className="text-xs text-warning/80">
              This client hasn&apos;t completed their questionnaire. You&apos;ll need to configure all fields manually.
            </p>
          </div>
        </div>
      )}

      {/* Ignore profile toggle */}
      {clientId && profileStatus !== "loading" && (
        <div className="flex items-center justify-between gap-3 rounded-lg border p-3">
          <div className="space-y-0.5">
            <Label htmlFor="ai-ignore-profile" className="text-sm font-medium cursor-pointer">
              Ignore athlete profile
            </Label>
            <p className="text-[11px] text-muted-foreground">
              Skip the client&apos;s questionnaire data, previous program and self-assessment, and create a program
              from scratch
            </p>
          </div>
          <Switch id="ai-ignore-profile" checked={ignoreProfile} onCheckedChange={onIgnoreProfileChange} />
        </div>
      )}

      {clientId && !ignoreProfile && <NoEquipmentNotice clientId={clientId} />}
      {clientId && !ignoreProfile && <PreviousProgramNote clientId={clientId} />}
      {clientId && !ignoreProfile && <SelfAssessmentNote clientId={clientId} />}

      {/* Questionnaire summary panel */}
      {profileStatus === "found" && profileSummary && !ignoreProfile && (
        <div className="rounded-lg border border-primary/20 bg-primary/5 overflow-hidden">
          <button
            type="button"
            onClick={() => setSummaryExpanded((prev) => !prev)}
            className="w-full flex items-center justify-between px-3 py-2.5 text-sm font-medium text-primary hover:bg-primary/10 transition-colors"
          >
            <span className="flex items-center gap-2">
              <ClipboardList className="size-4" />
              Questionnaire Summary
              <Badge variant="outline" className="text-xs px-1.5 py-0 border-primary/30 text-primary">
                Auto-filled
              </Badge>
            </span>
            {summaryExpanded ? <ChevronUp className="size-4" /> : <ChevronDown className="size-4" />}
          </button>

          {summaryExpanded && (
            <div className="px-3 pb-3 border-t border-primary/10">
              <Tabs defaultValue="profile" className="pt-2">
                <TabsList className="w-full">
                  <TabsTrigger value="profile" className="text-xs">
                    Profile
                  </TabsTrigger>
                  <TabsTrigger value="training" className="text-xs">
                    Training
                  </TabsTrigger>
                  <TabsTrigger value="schedule" className="text-xs">
                    Schedule
                  </TabsTrigger>
                  <TabsTrigger value="preferences" className="text-xs">
                    Preferences
                  </TabsTrigger>
                </TabsList>

                <TabsContent value="profile" className="space-y-2 pt-2">
                  <div className="grid grid-cols-2 gap-x-4 gap-y-2">
                    {profileSummary.dateOfBirth && (
                      <SummaryField label="Birth Year" value={profileSummary.dateOfBirth.slice(0, 4)} />
                    )}
                    {profileSummary.gender && (
                      <SummaryField
                        label="Gender"
                        value={GENDER_LABELS[profileSummary.gender] ?? profileSummary.gender}
                      />
                    )}
                    {profileSummary.sport && <SummaryField label="Sport" value={profileSummary.sport} />}
                    {profileSummary.position && <SummaryField label="Position" value={profileSummary.position} />}
                  </div>
                  {(profileSummary.sleepHours ||
                    profileSummary.stressLevel ||
                    profileSummary.occupationActivityLevel) && (
                    <>
                      <p className="text-xs font-medium text-muted-foreground pt-1">Recovery & Lifestyle</p>
                      <div className="grid grid-cols-2 gap-x-4 gap-y-2">
                        {profileSummary.sleepHours && (
                          <SummaryField
                            label="Sleep"
                            value={SLEEP_LABELS[profileSummary.sleepHours] ?? profileSummary.sleepHours}
                          />
                        )}
                        {profileSummary.stressLevel && (
                          <SummaryField
                            label="Stress"
                            value={STRESS_LABELS[profileSummary.stressLevel] ?? profileSummary.stressLevel}
                          />
                        )}
                        {profileSummary.occupationActivityLevel && (
                          <SummaryField
                            label="Occupation"
                            value={
                              OCCUPATION_LABELS[profileSummary.occupationActivityLevel] ??
                              profileSummary.occupationActivityLevel
                            }
                          />
                        )}
                      </div>
                    </>
                  )}
                </TabsContent>

                <TabsContent value="training" className="space-y-2 pt-2">
                  <div className="grid grid-cols-2 gap-x-4 gap-y-2">
                    {profileSummary.experienceLevel && (
                      <SummaryField
                        label="Experience"
                        value={LEVEL_LABELS[profileSummary.experienceLevel] ?? profileSummary.experienceLevel}
                      />
                    )}
                    {profileSummary.movementConfidence && (
                      <SummaryField
                        label="Movement Confidence"
                        value={
                          MOVEMENT_CONFIDENCE_LABELS[profileSummary.movementConfidence] ??
                          profileSummary.movementConfidence
                        }
                      />
                    )}
                    {profileSummary.trainingYears !== null && (
                      <SummaryField
                        label="Training Years"
                        value={`${profileSummary.trainingYears} year${profileSummary.trainingYears !== 1 ? "s" : ""}`}
                      />
                    )}
                  </div>
                  {profileSummary.trainingBackground && (
                    <div>
                      <p className="text-xs text-muted-foreground mb-0.5">Training Background</p>
                      <p className="text-sm">{profileSummary.trainingBackground}</p>
                    </div>
                  )}
                  {(profileSummary.injuries || profileSummary.injuryDetails.length > 0) && (
                    <div>
                      <p className="text-xs text-muted-foreground flex items-center gap-1 mb-1">
                        <AlertTriangle className="size-3" />
                        Injuries & Limitations
                      </p>
                      {profileSummary.injuries && <p className="text-sm">{profileSummary.injuries}</p>}
                      {profileSummary.injuryDetails.length > 0 && (
                        <div className="flex flex-wrap gap-1 mt-1">
                          {profileSummary.injuryDetails.map((injury, i) => (
                            <Badge key={i} variant="outline" className="text-xs gap-1 border-warning/30 text-warning">
                              {injury.area}
                              {injury.side ? ` (${injury.side})` : ""}
                              {injury.severity ? ` - ${injury.severity}` : ""}
                            </Badge>
                          ))}
                        </div>
                      )}
                    </div>
                  )}
                  {profileSummary.availableEquipment.length > 0 && (
                    <div>
                      <p className="text-xs text-muted-foreground flex items-center gap-1 mb-1">
                        <Dumbbell className="size-3" />
                        Available Equipment
                      </p>
                      <div className="flex flex-wrap gap-1">
                        {profileSummary.availableEquipment.map((eq) => (
                          <Badge key={eq} variant="outline" className="text-xs border-border">
                            {EQUIPMENT_LABELS[eq] ?? eq}
                          </Badge>
                        ))}
                      </div>
                    </div>
                  )}
                </TabsContent>

                <TabsContent value="schedule" className="space-y-2 pt-2">
                  <div className="grid grid-cols-2 gap-x-4 gap-y-2">
                    {profileSummary.preferredTrainingDays !== null && (
                      <SummaryField label="Sessions/Week" value={String(profileSummary.preferredTrainingDays)} />
                    )}
                    {profileSummary.preferredSessionMinutes !== null && (
                      <SummaryField label="Session Length" value={`${profileSummary.preferredSessionMinutes} min`} />
                    )}
                  </div>
                  {profileSummary.preferredDayNames.length > 0 && (
                    <div>
                      <p className="text-xs text-muted-foreground mb-1">Preferred Days</p>
                      <div className="flex flex-wrap gap-1">
                        {profileSummary.preferredDayNames.map((dayNum) => (
                          <Badge key={dayNum} variant="outline" className="text-xs border-border">
                            {DAY_NAMES[dayNum - 1] ?? `Day ${dayNum}`}
                          </Badge>
                        ))}
                      </div>
                    </div>
                  )}
                  {profileSummary.timeEfficiencyPreference && (
                    <SummaryField
                      label="Time Efficiency"
                      value={
                        TIME_EFFICIENCY_LABELS[profileSummary.timeEfficiencyPreference] ??
                        profileSummary.timeEfficiencyPreference
                      }
                    />
                  )}
                </TabsContent>

                <TabsContent value="preferences" className="space-y-2 pt-2">
                  {profileSummary.preferredTechniques.length > 0 && (
                    <div>
                      <p className="text-xs text-muted-foreground mb-1">Preferred Techniques</p>
                      <div className="flex flex-wrap gap-1">
                        {profileSummary.preferredTechniques.map((t) => (
                          <Badge key={t} variant="outline" className="text-xs border-border">
                            {TECHNIQUE_LABELS[t] ?? t}
                          </Badge>
                        ))}
                      </div>
                    </div>
                  )}
                  {profileSummary.likes && (
                    <div>
                      <p className="text-xs text-muted-foreground mb-0.5">Likes</p>
                      <p className="text-sm">{profileSummary.likes}</p>
                    </div>
                  )}
                  {profileSummary.dislikes && (
                    <div>
                      <p className="text-xs text-muted-foreground mb-0.5">Dislikes</p>
                      <p className="text-sm">{profileSummary.dislikes}</p>
                    </div>
                  )}
                  {profileSummary.notes && (
                    <div>
                      <p className="text-xs text-muted-foreground mb-0.5">Additional Notes</p>
                      <p className="text-sm">{profileSummary.notes}</p>
                    </div>
                  )}
                  {!profileSummary.preferredTechniques.length &&
                    !profileSummary.likes &&
                    !profileSummary.dislikes &&
                    !profileSummary.notes && (
                      <p className="text-xs text-muted-foreground italic">No preferences provided.</p>
                    )}
                </TabsContent>
              </Tabs>

              <p className="text-xs text-muted-foreground flex items-center gap-1 pt-2 mt-2 border-t border-primary/10">
                <Info className="size-3" />
                Goals, sessions/week, and session length were auto-filled. You can override them in the next step.
              </p>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

// ─── Step 2: Goals & Schedule ────────────────────────────────────────────────

function Step2GoalsSchedule({
  goals,
  toggleGoal,
  profileStatus,
  profileSummary,
  durationWeeks,
  setDurationWeeks,
  sessionsPerWeek,
  setSessionsPerWeek,
  sessionMinutes,
  setSessionMinutes,
}: {
  goals: string[]
  toggleGoal: (goal: string) => void
  profileStatus: "idle" | "loading" | "found" | "not_found"
  profileSummary: ProfileSummary | null
  durationWeeks: number
  setDurationWeeks: (v: number) => void
  sessionsPerWeek: number
  setSessionsPerWeek: (v: number) => void
  sessionMinutes: number
  setSessionMinutes: (v: number) => void
}) {
  return (
    <div className="space-y-4">
      {/* Goals */}
      <div className="space-y-2">
        <Label>
          Goals *
          {profileStatus === "found" && profileSummary && profileSummary.goals.length > 0 && (
            <Badge variant="outline" className="ml-2 text-xs px-1.5 py-0 border-primary/30 text-primary font-normal">
              from questionnaire
            </Badge>
          )}
        </Label>
        <div id="ai-goals" className="grid grid-cols-2 gap-2">
          {FITNESS_GOALS.map((goalValue) => (
            <label
              key={goalValue}
              className="flex items-center gap-2 rounded-lg border border-border px-3 py-2 text-sm cursor-pointer hover:bg-surface/50 transition-colors has-[:checked]:bg-primary/5 has-[:checked]:border-primary/30"
            >
              <Checkbox checked={goals.includes(goalValue)} onCheckedChange={() => toggleGoal(goalValue)} />
              <span>{GOAL_LABELS[goalValue] ?? goalValue}</span>
            </label>
          ))}
        </div>
        {goals.length === 0 && <p className="text-xs text-muted-foreground">Select at least one goal</p>}
      </div>

      {/* Duration & Sessions */}
      <div className="grid sm:grid-cols-2 gap-4">
        <div className="space-y-2">
          <Label htmlFor="ai-duration">Duration (weeks) *</Label>
          <Input
            id="ai-duration"
            type="number"
            min={1}
            max={52}
            value={durationWeeks}
            onChange={(e) => setDurationWeeks(Number(e.target.value))}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="ai-sessions">
            Sessions/Week *
            {profileStatus === "found" && profileSummary?.preferredTrainingDays !== null && (
              <Badge variant="outline" className="ml-2 text-xs px-1.5 py-0 border-primary/30 text-primary font-normal">
                from questionnaire
              </Badge>
            )}
          </Label>
          <Input
            id="ai-sessions"
            type="number"
            min={1}
            max={7}
            value={sessionsPerWeek}
            onChange={(e) => setSessionsPerWeek(Number(e.target.value))}
          />
        </div>
      </div>

      {/* Session minutes */}
      <div className="space-y-2">
        <Label htmlFor="ai-minutes">
          Session Length
          {profileStatus === "found" && profileSummary?.preferredSessionMinutes !== null && (
            <Badge variant="outline" className="ml-2 text-xs px-1.5 py-0 border-primary/30 text-primary font-normal">
              from questionnaire
            </Badge>
          )}
        </Label>
        <select
          id="ai-minutes"
          value={sessionMinutes}
          onChange={(e) => setSessionMinutes(Number(e.target.value))}
          className={selectClass}
        >
          {SESSION_DURATIONS.map((mins) => (
            <option key={mins} value={mins}>
              {mins} minutes
            </option>
          ))}
        </select>
      </div>
    </div>
  )
}

// ─── Step 3: Settings ────────────────────────────────────────────────────────

function Step3Settings({
  splitType,
  setSplitType,
  periodization,
  setPeriodization,
  selectedTier,
  setSelectedTier,
  audience,
  setAudience,
  priceDollars,
  setPriceDollars,
  additionalInstructions,
  setAdditionalInstructions,
  ignoreProfile,
  hasClient,
  error,
}: {
  splitType: string
  setSplitType: (v: string) => void
  periodization: string
  setPeriodization: (v: string) => void
  selectedTier: string
  setSelectedTier: (v: string) => void
  audience: "private" | "public"
  setAudience: (v: "private" | "public") => void
  priceDollars: string
  setPriceDollars: (v: string) => void
  additionalInstructions: string
  setAdditionalInstructions: (v: string) => void
  ignoreProfile: boolean
  hasClient: boolean
  error: string | null
}) {
  return (
    <div className="space-y-4">
      {/* Error banner */}
      {error && (
        <div className="rounded-lg bg-destructive/10 border border-destructive/20 p-3 flex items-start gap-2">
          <XCircle className="size-4 text-destructive shrink-0 mt-0.5" />
          <div className="space-y-1">
            <p className="text-sm font-medium text-destructive">Generation Failed</p>
            <p className="text-xs text-destructive/80">{error}</p>
          </div>
        </div>
      )}

      {/* Split Type & Periodization */}
      <div className="grid sm:grid-cols-2 gap-4">
        <div className="space-y-2">
          <Label htmlFor="ai-split">Split Type</Label>
          <select
            id="ai-split"
            value={splitType}
            onChange={(e) => setSplitType(e.target.value)}
            className={selectClass}
          >
            <option value="">Auto (AI decides)</option>
            {SPLIT_TYPES.map((st) => (
              <option key={st} value={st}>
                {SPLIT_TYPE_LABELS[st]}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-2">
          <Label htmlFor="ai-periodization">Periodization</Label>
          <select
            id="ai-periodization"
            value={periodization}
            onChange={(e) => setPeriodization(e.target.value)}
            className={selectClass}
          >
            <option value="">Auto (AI decides)</option>
            {PERIODIZATION_TYPES.map((p) => (
              <option key={p} value={p}>
                {PERIODIZATION_LABELS[p]}
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Tier */}
      <div className="space-y-2">
        <Label htmlFor="ai-tier">Tier</Label>
        <select
          id="ai-tier"
          value={selectedTier}
          onChange={(e) => setSelectedTier(e.target.value)}
          className={selectClass}
        >
          {PROGRAM_TIERS.map((t) => (
            <option key={t} value={t}>
              {TIER_LABELS[t]}
            </option>
          ))}
        </select>
        <p className="text-[11px] text-muted-foreground">{TIER_DESCRIPTIONS[selectedTier]}</p>
      </div>

      {/* Audience */}
      <div className="space-y-2">
        <Label>Audience</Label>
        <div className="grid gap-2">
          {/* Public */}
          <button
            type="button"
            onClick={() => setAudience("public")}
            className={cn(
              "flex items-start gap-3 rounded-lg border-2 px-3 py-2.5 text-left transition-colors",
              audience === "public" ? "border-primary bg-primary/5" : "border-border hover:border-muted-foreground/30",
            )}
          >
            <Globe
              className={cn("size-4 shrink-0 mt-0.5", audience === "public" ? "text-primary" : "text-muted-foreground")}
            />
            <div>
              <p className={cn("text-sm font-medium", audience === "public" ? "text-primary" : "text-foreground")}>
                Public
              </p>
              <p className="text-[11px] text-muted-foreground leading-snug">
                Available in the store for any client to purchase
              </p>
            </div>
          </button>

          {/* Private */}
          <button
            type="button"
            onClick={() => setAudience("private")}
            className={cn(
              "flex items-start gap-3 rounded-lg border-2 px-3 py-2.5 text-left transition-colors",
              audience === "private" ? "border-primary bg-primary/5" : "border-border hover:border-muted-foreground/30",
            )}
          >
            <Lock
              className={cn(
                "size-4 shrink-0 mt-0.5",
                audience === "private" ? "text-primary" : "text-muted-foreground",
              )}
            />
            <div>
              <p className={cn("text-sm font-medium", audience === "private" ? "text-primary" : "text-foreground")}>
                Private
              </p>
              <p className="text-[11px] text-muted-foreground leading-snug">
                Only visible to assigned clients — assign them from the program detail page
              </p>
            </div>
          </button>
        </div>
      </div>

      {/* Price */}
      {audience === "public" && (
        <div className="space-y-2">
          <Label htmlFor="ai-price">
            Price
            <span className="text-muted-foreground font-normal ml-1">(leave empty for free)</span>
          </Label>
          <div className="relative">
            <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm text-muted-foreground">$</span>
            <Input
              id="ai-price"
              type="number"
              min="0"
              step="0.01"
              placeholder="0.00"
              value={priceDollars}
              onChange={(e) => setPriceDollars(e.target.value)}
              className="pl-7"
            />
          </div>
          <p className="text-[11px] text-muted-foreground">
            {priceDollars && parseFloat(priceDollars) > 0
              ? `Client pays $${parseFloat(priceDollars).toFixed(2)} USD via Stripe checkout.`
              : "No payment required — client gets access for free."}
          </p>
        </div>
      )}

      {/* Additional Instructions */}
      <div className="space-y-2">
        <div className="flex items-center justify-between">
          <Label htmlFor="ai-instructions">
            {ignoreProfile && hasClient ? "Coach Instructions" : "Additional Instructions"}
            <span className="text-muted-foreground font-normal ml-1">
              {ignoreProfile && hasClient ? "(recommended)" : "(optional)"}
            </span>
          </Label>
          <TemplateSelector
            scope="week"
            currentText={additionalInstructions}
            onSelect={(prompt) =>
              setAdditionalInstructions(additionalInstructions ? `${additionalInstructions}\n\n${prompt}` : prompt)
            }
          />
        </div>
        <Textarea
          id="ai-instructions"
          value={additionalInstructions}
          onChange={(e) => setAdditionalInstructions(e.target.value)}
          placeholder={
            ignoreProfile && hasClient
              ? "Describe the program you want — goals, structure, focus areas, techniques..."
              : "e.g. Focus on posterior chain, include sprint work on lower body days..."
          }
          rows={ignoreProfile && hasClient ? 10 : 8}
          maxLength={MAX_COACH_INSTRUCTIONS}
          className="field-sizing-fixed resize-none"
        />
        <InstructionsLength text={additionalInstructions} />
      </div>
    </div>
  )
}
