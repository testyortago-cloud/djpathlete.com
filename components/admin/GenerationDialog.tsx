"use client"

import { useState, useEffect, useRef } from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { COACH_EMAIL } from "@/lib/constants"
import { Sparkles, Loader2, CheckCircle2, XCircle, Layers, AlertTriangle } from "lucide-react"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "@/components/ui/dialog"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { useAiJob } from "@/hooks/use-ai-job"
import { useAiJobsDock } from "@/hooks/use-ai-jobs-dock"
import { TemplateSelector } from "@/components/admin/TemplateSelector"
import { NotifyWhenDoneToggle } from "@/components/admin/NotifyWhenDoneToggle"
import {
  GenerationWarnings,
  extractWarnings,
  InstructionsUsedPanel,
  extractInstructionsUsed,
  InstructionCheckPanel,
  SlotFitPanel,
  extractSlotFit,
  extractInstructionCheck,
} from "@/components/admin/GenerationWarnings"
import { EquipmentOverrideField } from "@/components/admin/EquipmentOverrideField"
import { extractFieldErrors, formatFieldErrorList } from "@/lib/errors/humanize"
import { MAX_COACH_INSTRUCTIONS } from "@/lib/validators/ai-generation"
import { InstructionsLength } from "@/components/admin/InstructionsLength"

const DAY_NAMES = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]

// ─── Week mode props ───────────────────────────────────────────────────────

interface WeekModeProps {
  mode: "week"
  programId: string
  assignmentId?: string
  clientId?: string
  currentWeekCount: number
  onGenerated: (newWeekNumber: number) => void
  /** When set, fill this specific blank week instead of appending a new one */
  targetWeekNumber?: number
  poolExerciseIds?: string[]
  /**
   * Median working slots in a built week/day of this program, from the parent.
   * Drives the pre-flight "your strict pool can't cover this" warning. 0 = unknown
   * (nothing built yet) and suppresses the check rather than guessing.
   */
  typicalWorkingSlots?: number
}

// ─── Day mode props ────────────────────────────────────────────────────────

interface DayModeProps {
  mode: "day"
  programId: string
  assignmentId?: string
  clientId?: string
  weekNumber: number
  dayOfWeek: number
  onGenerated: () => void
  poolExerciseIds?: string[]
  /**
   * Median working slots in a built week/day of this program, from the parent.
   * Drives the pre-flight "your strict pool can't cover this" warning. 0 = unknown
   * (nothing built yet) and suppresses the check rather than guessing.
   */
  typicalWorkingSlots?: number
}

type GenerationDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Named on the dock card, so runs on several programs can be told apart. */
  programName?: string
} & (WeekModeProps | DayModeProps)

export function GenerationDialog(props: GenerationDialogProps) {
  const { open, onOpenChange, mode } = props
  const router = useRouter()
  const [instructions, setInstructions] = useState("")
  const [jobId, setJobId] = useState<string | null>(null)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [usePool, setUsePool] = useState(true)
  const [strictPool, setStrictPool] = useState(false)
  // null = no override (use the client's stored profile). An array, INCLUDING
  // an empty one, is an explicit statement about what they can reach.
  const [equipmentOverride, setEquipmentOverride] = useState<string[] | null>(null)
  const [notifyWhenDone, setNotifyWhenDone] = useState(true)
  const { addJob } = useAiJobsDock()

  const { status, result, error, reset } = useAiJob(jobId)

  const isGenerating = jobId !== null && (status === "pending" || status === "processing")
  const isComplete = status === "completed"
  const isFailed = status === "failed"

  const poolExerciseIds = props.poolExerciseIds ?? []
  const hasPool = poolExerciseIds.length > 0

  // Pre-flight pool coverage. A strict pool is the ENTIRE library for this run,
  // so when it holds fewer exercises than there are slots needing a distinct one,
  // repeats are arithmetic — not something the AI can be prompted out of. This is
  // exactly what produced Matthew C's week 3. Shown before any tokens are spent.
  const typicalWorkingSlots = props.typicalWorkingSlots ?? 0
  const poolShortfall =
    hasPool && usePool && strictPool && typicalWorkingSlots > 0
      ? typicalWorkingSlots - poolExerciseIds.length
      : 0
  const poolIsTooSmall = poolShortfall > 0

  // Derive labels based on mode
  const isWeek = mode === "week"
  const isFillingBlank = isWeek && !!props.targetWeekNumber
  const weekLabel = isWeek ? (props.targetWeekNumber ?? props.currentWeekCount + 1) : props.weekNumber
  const dayName = !isWeek ? DAY_NAMES[props.dayOfWeek - 1] : null
  const entityLabel = isWeek ? `Week ${weekLabel}` : dayName!

  // Elapsed timer — shown during generation so the user sees forward motion
  const [elapsedSec, setElapsedSec] = useState(0)
  useEffect(() => {
    if (!isGenerating) {
      setElapsedSec(0)
      return
    }
    const interval = setInterval(() => setElapsedSec((s) => s + 1), 1000)
    return () => clearInterval(interval)
  }, [isGenerating])

  // Auto-fire on completion: refresh parent data + close dialog, even if the
  // user never clicks "View Week". The Sonner toast is the persistent confirmation.
  const completionFiredRef = useRef(false)
  useEffect(() => {
    if (jobId === null) completionFiredRef.current = false
  }, [jobId])

  useEffect(() => {
    if (status !== "completed" || completionFiredRef.current) return
    completionFiredRef.current = true

    const r = result as { new_week_number?: number; exercises_added?: number } | null
    const exerciseCount = r?.exercises_added ?? 0

    if (isWeek) {
      const newWeekNumber = r?.new_week_number ?? weekLabel
      ;(props as WeekModeProps).onGenerated(newWeekNumber)
    } else {
      ;(props as DayModeProps).onGenerated()
    }
    router.refresh()

    const successMsg = isWeek
      ? `Week ${r?.new_week_number ?? weekLabel} ready — ${exerciseCount} exercises added`
      : `${dayName} filled — ${exerciseCount} exercises added`

    // A constrained generation must not auto-dismiss. The whole point of the
    // warnings panel is that the coach SEES why the week came out as it did.
    // The dialog already CLOSED at submit (handleSubmit hands off to the dock),
    // so "holding it open" was not enough — nothing brought it back, and every
    // warning since the dock arrived was written to the job and never shown
    // (2026-09-30: a 1-of-12 Monday). Reopen it on the finished state; a clean
    // run keeps the old hands-off behaviour.
    if (extractWarnings(result).length > 0) {
      toast.warning(`${successMsg} — with notes to review`)
      onOpenChange(true)
      return
    }

    const t = setTimeout(() => {
      toast.success(successMsg)
      setJobId(null)
      setInstructions("")
      reset()
      onOpenChange(false)
    }, 1800)

    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status])

  // A failure is the same story: the dialog closed at submit, so its error and
  // "Try Again" are unreachable unless it comes back.
  useEffect(() => {
    if (status === "failed" && jobId !== null) onOpenChange(true)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status])

  async function handleSubmit() {
    setIsSubmitting(true)
    try {
      const body: Record<string, unknown> = {
        ...(props.assignmentId && { assignment_id: props.assignmentId }),
        ...(props.clientId && { client_id: props.clientId }),
        admin_instructions: instructions || undefined,
        ...(hasPool && usePool && {
          pool_exercise_ids: poolExerciseIds,
          pool_mode: strictPool ? "strict" : "preferred",
        }),
        // Only sent when the coach switched it on. `[]` is meaningful ("nothing
        // at all"), so the key's PRESENCE is the signal, never its length.
        ...(equipmentOverride !== null && { equipment_override: equipmentOverride }),
      }

      if (isWeek) {
        body.target_week_number = props.targetWeekNumber ?? undefined
      } else {
        body.target_week_number = props.weekNumber
        body.target_day_of_week = props.dayOfWeek
      }

      if (notifyWhenDone) {
        body.notify_email = COACH_EMAIL
      }

      const response = await fetch(`/api/admin/programs/${props.programId}/generate-week`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(body),
      })

      if (!response.ok) {
        const data = await response.json()
        throw new Error(formatFieldErrorList(extractFieldErrors(data))[0] ?? (data.error || `Failed to start ${mode} generation`))
      }

      const data = await response.json()
      setJobId(data.jobId)
      // Push to the floating dock so the admin can close this dialog and
      // keep working — the dock keeps showing progress until completion.
      addJob({
        jobId: data.jobId,
        kind: isWeek ? "week" : "day",
        label: isWeek
          ? isFillingBlank
            ? `Fill Week ${weekLabel}`
            : `New Week ${weekLabel}`
          : `Week ${weekLabel} / ${dayName}`,
        context: props.programName,
        programId: props.programId,
      })
      // Auto-close so the admin sees the dock immediately. The dialog stays
      // available for a re-open if they want to watch step-by-step here.
      toast.success("Generation started — track progress in the bottom-right.")
      onOpenChange(false)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : `Failed to generate ${mode}`)
    } finally {
      setIsSubmitting(false)
    }
  }

  const [isCancelling, setIsCancelling] = useState(false)

  async function handleCancel() {
    if (!jobId || isCancelling) return
    setIsCancelling(true)
    try {
      await fetch("/api/admin/programs/generate/cancel", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ jobId }),
      })
    } catch {
      // Best-effort cancel
    }
    setJobId(null)
    setInstructions("")
    reset()
    setIsCancelling(false)
    onOpenChange(false)
  }

  function handleClose() {
    if (isGenerating) return
    if (isComplete) {
      if (isWeek) {
        const newWeekNumber = (result as { new_week_number?: number })?.new_week_number ?? weekLabel
        ;(props as WeekModeProps).onGenerated(newWeekNumber)
      } else {
        ;(props as DayModeProps).onGenerated()
      }
      router.refresh()
    }
    setJobId(null)
    setInstructions("")
    reset()
    onOpenChange(false)
  }

  function formatElapsed(seconds: number): string {
    const m = Math.floor(seconds / 60)
    const s = (seconds % 60).toString().padStart(2, "0")
    return `${m}:${s}`
  }

  function getProgressMessage(): string {
    if (status === "pending") return "Warming up the AI worker..."
    if (status === "processing") return `Generating ${entityLabel}... ${formatElapsed(elapsedSec)}`
    if (status === "completed") {
      const r = result as { new_week_number?: number; exercises_added?: number } | null
      if (isWeek) {
        return `Week ${r?.new_week_number ?? weekLabel} ready — ${r?.exercises_added ?? 0} exercises added`
      }
      return `${dayName} filled — ${r?.exercises_added ?? 0} exercises added`
    }
    if (status === "failed") return error ?? "Generation failed"
    return ""
  }

  // Dialog text
  const title = isWeek
    ? isFillingBlank
      ? `AI Fill Week ${weekLabel}`
      : `AI Generate Week ${weekLabel}`
    : `AI Generate ${dayName}`

  const description = isWeek
    ? isFillingBlank
      ? `Fill blank Week ${weekLabel} with AI-generated exercises based on the program structure${props.clientId ? ", previous weeks, and the client\u2019s workout logs" : " and previous weeks"}.`
      : `Generate a new week based on the existing program structure${props.clientId ? " and the client\u2019s workout logs" : ""}. The AI will apply appropriate progression.`
    : `Fill ${dayName} in Week ${(props as DayModeProps).weekNumber} with AI-generated exercises based on the program structure${props.clientId ? ", previous weeks, and the client\u2019s workout logs" : " and previous weeks"}.`

  const placeholder = isWeek
    ? "e.g., Make it a deload week, increase squat volume, add more posterior chain work..."
    : "e.g., Upper body push focus, include bench press variations..."

  const helperText = isWeek
    ? "Leave blank for automatic progression based on performance data."
    : "Leave blank for automatic programming based on the week\u2019s structure."

  const completedButtonLabel = isWeek
    ? `View Week ${(result as { new_week_number?: number })?.new_week_number ?? weekLabel}`
    : "Done"

  return (
    <Dialog open={open} onOpenChange={isGenerating ? handleCancel : handleClose}>
      <DialogContent
        className="sm:max-w-md max-h-[90vh] overflow-y-auto"
        onPointerDownOutside={isGenerating ? (e) => e.preventDefault() : undefined}
        onEscapeKeyDown={
          isGenerating
            ? (e) => {
                e.preventDefault()
                handleCancel()
              }
            : undefined
        }
      >
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Sparkles className="size-4 text-accent" />
            {title}
          </DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>

        {!isGenerating && !isComplete && !isFailed && (
          <div className="space-y-4">
            {hasPool && (
              <div className="space-y-2">
                <button
                  type="button"
                  className={`w-full flex items-center gap-2.5 rounded-lg border-2 px-3 py-2.5 text-left transition-colors ${
                    usePool ? "border-primary bg-primary/5" : "border-border hover:border-muted-foreground/30"
                  }`}
                  onClick={() => setUsePool(!usePool)}
                >
                  <div
                    className={`flex items-center justify-center size-5 rounded border-2 transition-colors ${
                      usePool ? "border-primary bg-primary" : "border-muted-foreground/30"
                    }`}
                  >
                    {usePool && (
                      <svg
                        className="size-3 text-white"
                        fill="none"
                        viewBox="0 0 24 24"
                        stroke="currentColor"
                        strokeWidth={3}
                      >
                        <path strokeLinecap="round" strokeLinejoin="round" d="M5 13l4 4L19 7" />
                      </svg>
                    )}
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex items-center gap-1.5">
                      <Layers className="size-3.5 text-primary" />
                      <span className="text-sm font-medium">Use Exercise Pool</span>
                      <span className="text-[10px] font-medium bg-primary/10 text-primary rounded-full px-1.5 py-0.5">
                        {poolExerciseIds.length}
                      </span>
                    </div>
                    <p className="text-xs text-muted-foreground mt-0.5">
                      {strictPool
                        ? "AI will select from your curated exercises only"
                        : "AI will strongly prefer your pool, filling gaps from the library when needed"}
                    </p>
                  </div>
                </button>
                {usePool && (
                  <div className="flex items-center justify-between rounded-lg border p-3 ml-6">
                    <div className="space-y-0.5">
                      <Label htmlFor="gen-strict-pool" className="text-sm font-medium cursor-pointer">
                        Strict pool
                      </Label>
                      <p className="text-[11px] text-muted-foreground">
                        Hard restrict to pool exercises only (no library fallback)
                      </p>
                    </div>
                    <Switch
                      id="gen-strict-pool"
                      checked={strictPool}
                      onCheckedChange={setStrictPool}
                      disabled={isSubmitting}
                    />
                  </div>
                )}
                {poolIsTooSmall && (
                  <div className="ml-6 rounded-lg border border-warning/40 bg-warning/10 p-3">
                    <div className="flex items-center gap-1.5">
                      <AlertTriangle className="size-3.5 shrink-0 text-warning" />
                      <p className="text-xs font-medium text-foreground">
                        Pool covers {poolExerciseIds.length} of about {typicalWorkingSlots} working slots
                      </p>
                    </div>
                    <p className="mt-1 text-[11px] leading-relaxed text-muted-foreground">
                      At least {poolShortfall} {poolShortfall === 1 ? "slot" : "slots"} will repeat an exercise —
                      strict mode has no library to fall back on. Add{" "}
                      {poolShortfall} more to the pool, or turn Strict off to let the AI fill the gaps.
                    </p>
                  </div>
                )}
              </div>
            )}

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label htmlFor="gen-instructions">Coach Instructions (optional)</Label>
                <TemplateSelector
                  scope={isWeek ? "week" : "day"}
                  currentText={instructions}
                  onSelect={(prompt) => setInstructions((prev) => (prev ? `${prev}\n\n${prompt}` : prompt))}
                />
              </div>
              <Textarea
                id="gen-instructions"
                placeholder={placeholder}
                value={instructions}
                onChange={(e) => setInstructions(e.target.value)}
                rows={8}
                maxLength={MAX_COACH_INSTRUCTIONS}
                disabled={isSubmitting}
                className="field-sizing-fixed resize-none"
              />
              <InstructionsLength text={instructions} />
              <p className="text-xs text-muted-foreground">{helperText}</p>
            </div>

            <EquipmentOverrideField
              clientId={props.clientId}
              value={equipmentOverride}
              onChange={setEquipmentOverride}
              disabled={isSubmitting}
            />

            <NotifyWhenDoneToggle
              checked={notifyWhenDone}
              onChange={setNotifyWhenDone}
              disabled={isSubmitting}
            />
          </div>
        )}

        {(isGenerating || isComplete || isFailed) && (
          <div className="flex flex-col items-center gap-3 py-4">
            {isGenerating && <Loader2 className="size-8 text-accent animate-spin" />}
            {isComplete && <CheckCircle2 className="size-8 text-success" />}
            {isFailed && <XCircle className="size-8 text-destructive" />}
            <p className="text-sm text-center text-muted-foreground">{getProgressMessage()}</p>
            {isComplete && <GenerationWarnings warnings={extractWarnings(result)} />}
            {isComplete && <InstructionsUsedPanel used={extractInstructionsUsed(result)} defaultOpen />}
            {isComplete && <InstructionCheckPanel check={extractInstructionCheck(result)} defaultOpen />}
            {isComplete && <SlotFitPanel items={extractSlotFit(result)} defaultOpen />}
            {isGenerating && (
              <p className="text-xs text-center text-muted-foreground/70">
                Usually takes 1–2 minutes. You can keep this tab open or come back later.
              </p>
            )}
          </div>
        )}

        <DialogFooter>
          {isGenerating && (
            <Button variant="outline" onClick={handleCancel} disabled={isCancelling}>
              {isCancelling ? (
                <>
                  <Loader2 className="size-3.5 animate-spin" />
                  Cancelling...
                </>
              ) : (
                "Cancel Generation"
              )}
            </Button>
          )}
          {!isGenerating && !isComplete && (
            <>
              <Button type="button" variant="outline" onClick={handleClose} disabled={isSubmitting}>
                Cancel
              </Button>
              <Button
                onClick={handleSubmit}
                disabled={isSubmitting || instructions.length > MAX_COACH_INSTRUCTIONS}
                className="gap-1.5"
              >
                {isSubmitting ? (
                  <>
                    <Loader2 className="size-3.5 animate-spin" />
                    Starting...
                  </>
                ) : (
                  <>
                    <Sparkles className="size-3.5" />
                    {/* Naming the consequence makes the click an informed one —
                        the pool-coverage warning sits directly above. */}
                    {poolIsTooSmall ? "Generate anyway" : "Generate"}
                  </>
                )}
              </Button>
            </>
          )}
          {isComplete && <Button onClick={handleClose}>{completedButtonLabel}</Button>}
          {isFailed && (
            <>
              <Button variant="outline" onClick={handleClose}>
                Close
              </Button>
              <Button
                onClick={() => {
                  setJobId(null)
                  reset()
                }}
              >
                Try Again
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
