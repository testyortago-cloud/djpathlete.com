"use client"

// components/admin/study/WriteUpPanel.tsx — what the Overview, Report and Listen tabs and a topic's page share: making one (the cost is
// shown first, and nothing is sent before it is accepted), how the run is going, whether what it was made from has
// changed since, and the last finished one. The tab itself draws that one.
import { useEffect, useState, type ReactNode } from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { RotateCcw } from "lucide-react"
import { Button } from "@/components/ui/button"
import { CostDialog } from "@/components/admin/study/CostDialog"
import { leftOutNote, unreadNote } from "@/components/admin/study/write-up-words"
import { STUDY_API, refreshAfter, refreshPage } from "@/components/admin/study/study-api"
import type { WriteUpKind } from "@/lib/db/study-outputs"
import type { OverviewChange } from "@/lib/study/overview-changes"
import type { Made, WriteUpView } from "@/lib/study/overview-view"

export const isOutOfDate = (view: WriteUpView<Made>, changed: boolean) =>
  view.finished !== null && view.state !== "writing" && changed

/** Every 5 s while one is being written, or a file is being read, then it stops. */
export function useRefreshWhile(writing: boolean) {
  const router = useRouter()
  useEffect(() => {
    if (!writing) return
    let looking = false
    let over = false
    const timer = setInterval(async () => {
      if (looking) return
      looking = true
      await refreshPage(router, () => !over)
      looking = false
    }, 5000)
    return () => {
      over = true
      clearInterval(timer)
    }
  }, [writing, router])
}

/** At least 44px on a phone. */
export const TAP = "h-11 md:h-9"
export const SELECT = `${TAP} rounded-md border border-border bg-white px-3 text-sm text-foreground shadow-sm disabled:opacity-50`

export function WriteUpPanel<F extends Made>({
  id,
  kind,
  view,
  changes = [],
  reportChanged = false,
  filesChanged = false,
  intro,
  writing,
  children,
}: {
  /** The course's, or the topic's for a "page". */
  id: string
  kind: WriteUpKind | "page"
  /** Null when none was ever started. */
  view: WriteUpView<F> | null
  /** What is different in the course's files. The audio does not follow the files, but the report: `reportChanged`. */
  changes?: OverviewChange[]
  reportChanged?: boolean
  /** Something in the files has changed, when there is no list of what. */
  filesChanged?: boolean
  /** What it is, shown before the first one is made. */
  intro: string
  /** Shown while one is being written. */
  writing: string
  children: (finished: F) => ReactNode
}) {
  const router = useRouter()
  // A topic has one kind of write-up, so its route does not ask which.
  const ofCourse = kind === "page" ? null : { kind }
  const url = `${STUDY_API}/${ofCourse ? "courses" : "topics"}/${id}/generate`
  const [asking, setAsking] = useState(false)
  const outOfDate = view !== null && isOutOfDate(view, changes.length > 0 || reportChanged || filesChanged)
  const makeAgain = (
    <Button variant="outline" className={TAP} onClick={() => setAsking(true)}>
      Make again
    </Button>
  )
  return (
    <>
      {!view && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="max-w-2xl text-muted-foreground">{intro}</p>
          <Button className={TAP} onClick={() => setAsking(true)}>
            Make {kind}
          </Button>
        </div>
      )}
      {view?.state === "ready" && !outOfDate && <div className="flex justify-end">{makeAgain}</div>}
      {/* Both always on the page: a screen reader only says what changes in one, not one that appears with its words. */}
      <p role="status" className={view?.state === "writing" ? "rounded-lg bg-surface px-4 py-3" : "sr-only"}>
        {view?.state === "writing" && writing}
      </p>
      <div
        className={
          view?.state === "failed"
            ? "flex flex-wrap items-center justify-between gap-3 rounded-lg bg-error/10 px-4 py-3"
            : "sr-only"
        }
      >
        <p role="alert">{view?.state === "failed" && view.reason}</p>
        {view?.state === "failed" && (
          <Button variant="outline" className={TAP} onClick={() => setAsking(true)}>
            <RotateCcw className="size-4" /> Try again
          </Button>
        )}
      </div>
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
          costUrl={ofCourse ? `${url}?kind=${kind}` : url}
          url={url}
          body={({ resumes }) => ({ ...ofCourse, mode: resumes ? "resume" : "new" })}
          onClose={() => setAsking(false)}
          onDone={(_, problem) => {
            // Long enough to read the longest one.
            if (problem) toast.error(problem, { duration: 10_000 })
            setAsking(false)
            // Refused or not, the page shows how it stands now: already being written, which starts the 5 s refresh, or
            // why it could not start.
            void refreshAfter(router)
          }}
        />
      )}
    </>
  )
}

function MadeNote({ made: { madeOn, droppedLines, unreadFiles } }: { made: Made }) {
  return (
    <p className="border-t border-border pt-4 text-xs text-muted-foreground">
      Made on {madeOn}.{droppedLines > 0 && ` ${leftOutNote(droppedLines)}`}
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
