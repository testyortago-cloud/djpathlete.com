"use client"

// components/admin/study/CourseOverview.tsx — the overview at the top of a course page: making one (the cost is shown
// first, and nothing is sent before it is accepted), how the run is going, and the last finished one with its sources.
import { useEffect, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { RotateCcw, ScrollText } from "lucide-react"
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
import type { OverviewView } from "@/lib/study/overview-view"

type Finished = NonNullable<OverviewView["finished"]>
type Sections = Finished["course"]

const HEADINGS: Record<string, string> = {
  key_ideas: "Key ideas",
  tests_and_exercises: "Tests and exercises",
  rules_of_thumb: "Rules of thumb",
}

export function CourseOverview({ courseId, overview }: { courseId: string; overview: OverviewView | null }) {
  const router = useRouter()
  const [asking, setAsking] = useState(false)
  const writing = overview?.state === "writing"

  // The same refresh as file reading: every 5 s while it is being written, then it stops.
  useEffect(() => {
    if (!writing) return
    const timer = setInterval(() => router.refresh(), 5000)
    return () => clearInterval(timer)
  }, [writing, router])

  const finished = overview?.finished ?? null
  return (
    <section aria-labelledby="study-overview" className="rounded-xl border border-border bg-white shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border px-6 py-4">
        <h2 id="study-overview" className="flex items-center gap-2 text-base font-semibold text-primary">
          <ScrollText className="size-5 text-muted-foreground" aria-hidden="true" />
          Overview
        </h2>
        {!overview && (
          <Button size="sm" onClick={() => setAsking(true)}>
            Make overview
          </Button>
        )}
        {overview?.state === "ready" && (
          <Button variant="outline" size="sm" onClick={() => setAsking(true)}>
            Make again
          </Button>
        )}
      </div>

      <div className="space-y-6 px-6 py-4 text-sm">
        {!overview && (
          <p className="text-muted-foreground">
            A short summary of each module and of the whole course. Every point links to the page or moment it came
            from.
          </p>
        )}
        {writing && (
          <p role="status" className="rounded-lg bg-surface px-4 py-3">
            Writing the overview. This takes a few minutes.
          </p>
        )}
        {overview?.state === "failed" && (
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg bg-error/10 px-4 py-3">
            <p role="alert">{overview.reason}</p>
            <Button variant="outline" size="sm" onClick={() => setAsking(true)}>
              <RotateCcw className="size-4" /> Try again
            </Button>
          </div>
        )}
        {finished && <FinishedOverview overview={finished} />}
      </div>

      {asking && (
        <CostDialog
          url={`${STUDY_API}/courses/${courseId}/generate`}
          onClose={() => setAsking(false)}
          onStarted={() => {
            setAsking(false)
            router.refresh() // the block now says "Writing…", which starts the 5 s refresh
          }}
        />
      )}
    </section>
  )
}

type Cost = { estimate: { usd: number; label: string }; unreadFiles: number; resumes: boolean }

/** Mounted only while open, so each opening asks for the cost afresh. */
function CostDialog({ url, onClose, onStarted }: { url: string; onClose: () => void; onStarted: () => void }) {
  const [cost, setCost] = useState<Cost | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [changed, setChanged] = useState<string | null>(null)
  const [sending, setSending] = useState(false)

  useEffect(() => {
    let closed = false
    studyApi<Cost>(`${url}?kind=overview`, "GET").then(
      (c) => !closed && setCost(c),
      (err) => !closed && setProblem(messageOf(err)),
    )
    return () => {
      closed = true
    }
  }, [url])

  async function start({ estimate, resumes }: Cost) {
    setSending(true)
    try {
      const mode = resumes ? "resume" : "new"
      await studyApi(url, "POST", { kind: "overview", confirm: true, mode, shownUsd: estimate.usd })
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
          <DialogTitle>Make overview</DialogTitle>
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
            Make overview
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function FinishedOverview({ overview }: { overview: Finished }) {
  const { course, modules, madeOn, droppedLines, unreadFiles } = overview
  return (
    <>
      {course.length > 0 && (
        <div className="space-y-4">
          <h3 className="font-semibold text-primary">The whole course</h3>
          <SectionList sections={course} />
        </div>
      )}
      {modules.map((m) => (
        <div key={m.id} className="space-y-4 border-t border-border pt-4 first:border-t-0 first:pt-0">
          <h3 className="font-semibold text-primary">{m.title}</h3>
          {m.sections.length ? (
            <SectionList sections={m.sections} />
          ) : (
            <p className="text-muted-foreground">Nothing in this module could be backed up by its files.</p>
          )}
        </div>
      ))}
      <p className="border-t border-border pt-4 text-xs text-muted-foreground">
        Made on {madeOn}.
        {droppedLines > 0 &&
          ` ${droppedLines} ${droppedLines === 1 ? "line was" : "lines were"} left out because your files did not back ${droppedLines === 1 ? "it" : "them"} up.`}
        {unreadFiles > 0 &&
          ` ${unreadFiles} ${unreadFiles === 1 ? "file was" : "files were"} not read yet when this was made.`}
      </p>
    </>
  )
}

function SectionList({ sections }: { sections: Sections }) {
  return sections.map((s) => (
    <div key={s.key}>
      <h4 className="font-medium text-primary">{HEADINGS[s.key] ?? s.key}</h4>
      <ul className="mt-1 list-disc space-y-1.5 pl-5">
        {s.lines.map((l, i) => (
          <li key={i}>
            {l.text}{" "}
            <span className="inline-flex flex-wrap gap-x-3 text-xs text-muted-foreground">
              {l.sources.map((src) =>
                src.href ? (
                  <Link
                    key={src.label + src.href}
                    href={src.href}
                    className="underline underline-offset-2 hover:text-primary"
                  >
                    {src.label}
                  </Link>
                ) : (
                  <span key={src.label}>{src.label}</span>
                ),
              )}
            </span>
          </li>
        ))}
      </ul>
    </div>
  ))
}
