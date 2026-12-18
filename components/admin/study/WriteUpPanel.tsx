"use client"

// components/admin/study/WriteUpPanel.tsx — what the Overview and Report tabs share: making one (the cost is shown first,
// and nothing is sent before it is accepted), how the run is going, whether the files have changed since, and the last
// finished one. The tab itself draws that one.
import { useEffect, useState, type ReactNode } from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { RotateCcw } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { STUDY_API, messageOf, studyApi } from "@/components/admin/study/study-api"
import type { WriteUpKind } from "@/lib/db/study-outputs"
import type { OverviewChange } from "@/lib/study/overview-changes"
import type { Made, WriteUpView } from "@/lib/study/overview-view"

/** Every section's name on the page, by its key. */
export const HEADINGS: Record<string, string> = {
  key_ideas: "Key ideas",
  teaching: "What it teaches",
  tests_and_exercises: "Tests and exercises",
  rules_of_thumb: "Rules of thumb",
}

export const isOutOfDate = (view: WriteUpView<Made>, changes: OverviewChange[]) =>
  view.finished !== null && view.state !== "writing" && changes.length > 0

export function WriteUpPanel<F extends Made>({
  courseId,
  kind,
  view,
  changes,
  intro,
  writing,
  children,
}: {
  courseId: string
  kind: WriteUpKind
  /** Null when none was ever started. */
  view: WriteUpView<F> | null
  changes: OverviewChange[]
  /** What it is, shown before the first one is made. */
  intro: string
  /** Shown while one is being written. */
  writing: string
  children: (finished: F) => ReactNode
}) {
  const router = useRouter()
  const [asking, setAsking] = useState(false)
  const outOfDate = view !== null && isOutOfDate(view, changes)
  const makeAgain = (
    <Button variant="outline" size="sm" onClick={() => setAsking(true)}>
      Make again
    </Button>
  )
  return (
    <>
      {!view && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="max-w-2xl text-muted-foreground">{intro}</p>
          <Button size="sm" onClick={() => setAsking(true)}>
            Make {kind}
          </Button>
        </div>
      )}
      {view?.state === "ready" && !outOfDate && <div className="flex justify-end">{makeAgain}</div>}
      {view?.state === "writing" && (
        <p role="status" className="rounded-lg bg-surface px-4 py-3">
          {writing}
        </p>
      )}
      {view?.state === "failed" && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-error/10 px-4 py-3">
          <p role="alert">{view.reason}</p>
          <Button variant="outline" size="sm" onClick={() => setAsking(true)}>
            <RotateCcw className="size-4" /> Try again
          </Button>
        </div>
      )}
      {/* After a failed run, Try again is just above. */}
      {outOfDate && <FilesChanged changes={changes}>{view.state === "ready" && makeAgain}</FilesChanged>}
      {view?.finished && (
        <>
          {children(view.finished)}
          <MadeNote made={view.finished} />
        </>
      )}

      {asking && (
        <CostDialog
          courseId={courseId}
          kind={kind}
          onClose={() => setAsking(false)}
          onStarted={() => {
            setAsking(false)
            router.refresh() // the block now says "Writing…", which starts the 5 s refresh
          }}
        />
      )}
    </>
  )
}

function MadeNote({ made: { madeOn, droppedLines, unreadFiles } }: { made: Made }) {
  return (
    <p className="border-t border-border pt-4 text-xs text-muted-foreground">
      Made on {madeOn}.
      {droppedLines > 0 &&
        ` ${droppedLines} ${droppedLines === 1 ? "line was" : "lines were"} left out because your files did not back ${droppedLines === 1 ? "it" : "them"} up.`}
      {unreadFiles > 0 &&
        ` ${unreadFiles} ${unreadFiles === 1 ? "file was" : "files were"} not read yet when this was made.`}
    </p>
  )
}

type Cost = { estimate: { usd: number; label: string }; unreadFiles: number; resumes: boolean }

/** Mounted only while open, so each opening asks for the cost afresh. */
function CostDialog({
  courseId,
  kind,
  onClose,
  onStarted,
}: {
  courseId: string
  kind: WriteUpKind
  onClose: () => void
  onStarted: () => void
}) {
  const url = `${STUDY_API}/courses/${courseId}/generate`
  const [cost, setCost] = useState<Cost | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [changed, setChanged] = useState<string | null>(null)
  const [sending, setSending] = useState(false)

  useEffect(() => {
    let closed = false
    studyApi<Cost>(`${url}?kind=${kind}`, "GET").then(
      (c) => !closed && setCost(c),
      (err) => !closed && setProblem(messageOf(err)),
    )
    return () => {
      closed = true
    }
  }, [url, kind])

  async function start({ estimate, resumes }: Cost) {
    setSending(true)
    try {
      const mode = resumes ? "resume" : "new"
      await studyApi(url, "POST", { kind, confirm: true, mode, shownUsd: estimate.usd })
    } catch (err) {
      // It would cost more than was shown: nothing was started. Show the new cost and wait for another press.
      const now = (err as { data?: Partial<Cost> | null }).data
      if (now?.estimate) {
        setCost(now as Cost)
        setChanged(messageOf(err))
        setSending(false)
        return
      }
      toast.error(messageOf(err))
    }
    // Refused or not, the page shows how it stands now: already being written, or why it could not start.
    onStarted()
  }

  const unread = cost?.unreadFiles ?? 0
  return (
    <Dialog open onOpenChange={(open) => !open && !sending && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Make {kind}</DialogTitle>
          <DialogDescription>
            {problem ?? (cost ? `This will cost ${cost.estimate.label}.` : "Working out the cost…")}
          </DialogDescription>
        </DialogHeader>
        {changed && (
          <p role="alert" className="rounded-lg bg-warning/10 px-4 py-3 text-sm">
            {changed}
          </p>
        )}
        {unread > 0 && (
          <p className="text-sm">
            {unread === 1
              ? "1 file has not been read yet, so it will not be in it."
              : `${unread} files have not been read yet, so they will not be in it.`}
          </p>
        )}
        <DialogFooter>
          <Button variant="outline" disabled={sending} onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={sending || !cost} onClick={() => cost && void start(cost)}>
            Make {kind}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

const CHANGES: [OverviewChange["change"], string][] = [
  ["changed", "Changed"],
  ["new", "Not in it yet"],
  ["gone", "No files ready in"],
]

/** A notice, not an error: what was made is still there to read. `children` is what to do about it. */
export function FilesChanged({ changes, children }: { changes: OverviewChange[]; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-warning/10 px-4 py-3">
      <div className="min-w-0 space-y-1 wrap-anywhere">
        <p className="font-medium">Your files have changed since this was made.</p>
        <ul role="list">
          {CHANGES.map(([change, label]) => {
            const titles = changes.filter((c) => c.change === change).map((c) => c.title)
            return titles.length > 0 && <li key={change}>{`${label}: ${titles.join(", ")}`}</li>
          })}
        </ul>
      </div>
      {children}
    </div>
  )
}
