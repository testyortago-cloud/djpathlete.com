"use client"

import { useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { COACH_EMAIL } from "@/lib/constants"
import { Sparkles, Loader2, CheckCircle2, XCircle, Layers } from "lucide-react"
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
import { useInFlightWeekGeneration } from "@/hooks/use-in-flight-week-generation"
import { TemplateSelector } from "@/components/admin/TemplateSelector"
import { EnhanceTextareaButton } from "@/components/admin/ai-templates/enhance-textarea-button"
import { NotifyWhenDoneToggle } from "@/components/admin/NotifyWhenDoneToggle"
import { extractFieldErrors, formatFieldErrorList } from "@/lib/errors/humanize"
import { MAX_COACH_INSTRUCTIONS } from "@/lib/validators/ai-generation"
import { InstructionsLength } from "@/components/admin/InstructionsLength"

const DAY_NAMES = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"]

interface GenerateDayDialogProps {
  open: boolean
  onOpenChange: (open: boolean) => void
  programId: string
  assignmentId?: string
  clientId?: string
  weekNumber: number
  dayOfWeek: number
  poolExerciseIds?: string[]
  onDayGenerated: () => void
}

export function GenerateDayDialog({
  open,
  onOpenChange,
  programId,
  assignmentId,
  clientId,
  weekNumber,
  dayOfWeek,
  poolExerciseIds = [],
  onDayGenerated,
}: GenerateDayDialogProps) {
  const router = useRouter()
  const [instructions, setInstructions] = useState("")
  const [ignoreProfile, setIgnoreProfile] = useState(false)
  const [jobId, setJobId] = useState<string | null>(null)
  const [isSubmitting, setIsSubmitting] = useState(false)
  const [usePool, setUsePool] = useState(true)
  const [strictPool, setStrictPool] = useState(false)
  const [notifyWhenDone, setNotifyWhenDone] = useState(true)

  const { status, result, error, reset } = useAiJob(jobId)

  // Re-attach to a generation already running for this day — component state
  // resets on reload/reopen, so without this the form reappears and the coach
  // can queue a duplicate.
  const { inFlightJobId } = useInFlightWeekGeneration({
    open,
    programId,
    targetWeekNumber: weekNumber,
    targetDayOfWeek: dayOfWeek,
  })
  useEffect(() => {
    if (inFlightJobId && !jobId) setJobId(inFlightJobId)
  }, [inFlightJobId, jobId])

  const isGenerating = jobId !== null && (status === "pending" || status === "processing")
  const isComplete = status === "completed"
  const isFailed = status === "failed"

  const dayName = DAY_NAMES[dayOfWeek - 1]
  const hasPool = poolExerciseIds.length > 0

  async function handleSubmit() {
    setIsSubmitting(true)
    try {
      const response = await fetch(`/api/admin/programs/${programId}/generate-week`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          ...(assignmentId && { assignment_id: assignmentId }),
          ...(clientId && { client_id: clientId }),
          admin_instructions: instructions || undefined,
          target_week_number: weekNumber,
          target_day_of_week: dayOfWeek,
          ...(hasPool && usePool && {
            pool_exercise_ids: poolExerciseIds,
            pool_mode: strictPool ? "strict" : "preferred",
          }),
          ...(ignoreProfile && { ignore_profile: true }),
          ...(notifyWhenDone ? { notify_email: COACH_EMAIL } : {}),
        }),
      })

      if (!response.ok) {
        const data = await response.json()
        throw new Error(formatFieldErrorList(extractFieldErrors(data))[0] ?? (data.error || "Failed to start day generation"))
      }

      const data = await response.json()
      setJobId(data.jobId)
    } catch (err) {
      toast.error(err instanceof Error ? err.message : "Failed to generate day")
    } finally {
      setIsSubmitting(false)
    }
  }

  const [isCancelling, setIsCancelling] = useState(false)

  async function handleCancelJob() {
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
    setIgnoreProfile(false)
    setStrictPool(false)
    reset()
    setIsCancelling(false)
    onOpenChange(false)
  }

  function handleClose() {
    if (isGenerating) return
    if (isComplete) {
      onDayGenerated()
      router.refresh()
    }
    setJobId(null)
    setInstructions("")
    setIgnoreProfile(false)
    setStrictPool(false)
    reset()
    onOpenChange(false)
  }

  function getProgressMessage(): string {
    if (status === "pending") return "Queued..."
    if (status === "processing") return `Generating ${dayName}...`
    if (status === "completed") {
      const r = result as { exercises_added?: number } | null
      return `${dayName} generated with ${r?.exercises_added ?? 0} exercises!`
    }
    if (status === "failed") return error ?? "Generation failed"
    return ""
  }

  return (
    <Dialog open={open} onOpenChange={handleClose}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Sparkles className="size-4 text-accent" />
            AI Generate {dayName}
          </DialogTitle>
          <DialogDescription>
            Fill {dayName} in Week {weekNumber} with AI-generated exercises based on the program structure
            {clientId ? ", previous weeks, and the client\u2019s workout logs" : " and previous weeks"}.
          </DialogDescription>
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
                      <Label htmlFor="day-strict-pool" className="text-sm font-medium cursor-pointer">
                        Strict pool
                      </Label>
                      <p className="text-[11px] text-muted-foreground">
                        Hard restrict to pool exercises only (no library fallback)
                      </p>
                    </div>
                    <Switch
                      id="day-strict-pool"
                      checked={strictPool}
                      onCheckedChange={setStrictPool}
                      disabled={isSubmitting}
                    />
                  </div>
                )}
              </div>
            )}

            <div className="flex items-center justify-between rounded-lg border p-3">
              <div className="space-y-0.5">
                <Label htmlFor="day-ignore-profile" className="text-sm font-medium cursor-pointer">
                  Ignore athlete profile
                </Label>
                <p className="text-[11px] text-muted-foreground">
                  {clientId
                    ? "Skip the client\u2019s profile and create from your instructions"
                    : "Generate based on your instructions only"}
                </p>
              </div>
              <Switch
                id="day-ignore-profile"
                checked={ignoreProfile}
                onCheckedChange={setIgnoreProfile}
                disabled={isSubmitting}
              />
            </div>

            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label htmlFor="day-instructions">
                  {ignoreProfile ? "Coach Instructions (recommended)" : "Coach Instructions (optional)"}
                </Label>
                <div className="flex items-center gap-1">
                  <EnhanceTextareaButton
                    value={instructions}
                    scope="day"
                    onApply={setInstructions}
                  />
                  <TemplateSelector
                    scope="day"
                    currentText={instructions}
                    onSelect={(prompt) => setInstructions((prev) => (prev ? `${prev}\n\n${prompt}` : prompt))}
                  />
                </div>
              </div>
              <Textarea
                id="day-instructions"
                placeholder={
                  ignoreProfile
                    ? "Describe what you want — focus areas, intensity, techniques..."
                    : `e.g., Upper body push focus, include bench press variations...`
                }
                value={instructions}
                onChange={(e) => setInstructions(e.target.value)}
                rows={8}
                maxLength={MAX_COACH_INSTRUCTIONS}
                disabled={isSubmitting}
                className="field-sizing-fixed resize-none"
              />
              <InstructionsLength text={instructions} />
              {!ignoreProfile && (
                <p className="text-xs text-muted-foreground">
                  Leave blank for automatic programming based on the week&apos;s structure.
                </p>
              )}
            </div>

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
          </div>
        )}

        <DialogFooter>
          {isGenerating && (
            <Button variant="outline" onClick={handleCancelJob} disabled={isCancelling}>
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
                    Generate
                  </>
                )}
              </Button>
            </>
          )}
          {isComplete && <Button onClick={handleClose}>Done</Button>}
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
