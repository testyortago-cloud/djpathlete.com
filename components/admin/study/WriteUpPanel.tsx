"use client"

// components/admin/study/WriteUpPanel.tsx — what the Overview, Report and Listen tabs share: making one (the cost is
// shown first, and nothing is sent before it is accepted), how the run is going, whether what it was made from has
// changed since, and the last finished one. The tab itself draws that one.
import { useState, type ReactNode } from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { RotateCcw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { CostDialog } from "@/components/admin/study/CostDialog"
import { unreadNote } from "@/components/admin/study/write-up-words"
import { STUDY_API } from "@/components/admin/study/study-api"
import type { WriteUpKind } from "@/lib/db/study-outputs"
import type { OverviewChange } from "@/lib/study/overview-changes"
import type { Made, WriteUpView } from "@/lib/study/overview-view"

export const isOutOfDate = (view: WriteUpView<Made>, changed: boolean) =>
  view.finished !== null && view.state !== "writing" && changed

export function WriteUpPanel<F extends Made>({
  courseId,
  kind,
  view,
  changes = [],
  reportChanged = false,
  intro,
  writing,
  children,
}: {
  courseId: string
  kind: WriteUpKind
  /** Null when none was ever started. */
  view: WriteUpView<F> | null
  /** What is different in the course's files. The audio does not follow the files, but the report: `reportChanged`. */
  changes?: OverviewChange[]
  reportChanged?: boolean
  /** What it is, shown before the first one is made. */
  intro: string
  /** Shown while one is being written. */
  writing: string
  children: (finished: F) => ReactNode
}) {
  const router = useRouter()
  const url = `${STUDY_API}/courses/${courseId}/generate`
  const [asking, setAsking] = useState(false)
  const outOfDate = view !== null && isOutOfDate(view, changes.length > 0 || reportChanged)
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
      {outOfDate && (
        <FilesChanged changes={changes} what={reportChanged ? "report has" : "files have"}>
          {view.state === "ready" && makeAgain}
        </FilesChanged>
      )}
      {view?.finished && (
        <>
          {children(view.finished)}
          <MadeNote made={view.finished} />
        </>
      )}

      {asking && (
        <CostDialog
          title={`Make ${kind}`}
          costUrl={`${url}?kind=${kind}`}
          url={url}
          body={({ resumes }) => ({ kind, mode: resumes ? "resume" : "new" })}
          onClose={() => setAsking(false)}
          onDone={(_, problem) => {
            if (problem) toast.error(problem)
            setAsking(false)
            // Refused or not, the page shows how it stands now: already being written, which starts the 5 s refresh, or
            // why it could not start.
            router.refresh()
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
      {unreadFiles > 0 && ` ${unreadNote(unreadFiles)}`}
    </p>
  )
}

const CHANGES: [OverviewChange["change"], string][] = [
  ["changed", "Changed"],
  ["new", "Not in it yet"],
  ["gone", "No files ready in"],
]

/** A notice, not an error: what was made is still there to read. `children` is what to do about it. */
export function FilesChanged({
  changes,
  what = "files have",
  children,
}: {
  changes: OverviewChange[]
  what?: "files have" | "report has"
  children: ReactNode
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-warning/10 px-4 py-3">
      <div className="min-w-0 space-y-1 wrap-anywhere">
        <p className="font-medium">Your {what} changed since this was made.</p>
        {changes.length > 0 && (
          <ul role="list">
            {CHANGES.map(([change, label]) => {
              const titles = changes.filter((c) => c.change === change).map((c) => c.title)
              return titles.length > 0 && <li key={change}>{`${label}: ${titles.join(", ")}`}</li>
            })}
          </ul>
        )}
      </div>
      {children}
    </div>
  )
}
