"use client"

// components/admin/study/GapsPanel.tsx — the Gaps page's list: the questions that no course covers, what is left to
// study or what was dismissed, moving one between the two, and starting a post about one in the blog writer.
import { useEffect, useRef, useState, useTransition } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { LoaderCircle, PenLine, Undo2, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  DataTable,
  DataTableBadge,
  DataTableCard,
  DataTableCell,
  DataTableEmpty,
  DataTableHead,
  DataTableHeader,
  DataTableRow,
  DataTableToolbar,
} from "@/components/ui/data-table"
import { GENERIC_ERROR, STUDY_API, messageOf, statusOf, studyApi } from "@/components/admin/study/study-api"
import { SELECT, TAP } from "@/components/admin/study/WriteUpPanel"
import { costLabel, MOST_QUESTION_PASSAGES, outlineCost } from "@/lib/study/estimate"
import { BLOG_WRITER_WITH_OUTLINE, keepOutline } from "@/lib/study/outline-handover"
import type { GapView } from "@/lib/study/question-view"
import { cn } from "@/lib/utils"

const STATES: Record<GapView["status"], { says: string; tone: "success" | "info" | "neutral" }> = {
  open: { says: "To study", tone: "info" },
  drafted: { says: "Post started", tone: "success" },
  dismissed: { says: "Dismissed", tone: "neutral" },
}

const LIST_CHANGED = "This list has changed. Here is the new one."
const NOT_KEPT =
  "Your browser did not keep the outline, so it cannot be opened. Let this site store data, then press Draft a post again."
/** Sonner's own buttons are 24 px high. */
const TOAST_TAP = "max-md:h-11! max-md:px-4!"

/** `gaps` are in the order they are shown. `canDraft`: he may open the blog writer. */
export function GapsPanel({ gaps, canDraft }: { gaps: GapView[]; canDraft: boolean }) {
  const router = useRouter()
  const [show, setShow] = useState("study")
  /** The gap whose outline is being written. Only one at a time: each costs money. */
  const [drafting, setDrafting] = useState<string | null>(null)
  const onThisPage = useRef(false)
  useEffect(() => {
    onThisPage.current = true
    return () => void (onThisPage.current = false)
  }, [])
  const dismissed = show === "dismissed"
  const shown = gaps.filter((g) => (g.status === "dismissed") === dismissed)

  async function draft(id: string) {
    setDrafting(id)
    try {
      const { prompt } = await studyApi<{ prompt: string }>(`${STUDY_API}/gaps/${id}/outline`, "POST")
      if (!keepOutline(prompt)) {
        toast.error(NOT_KEPT)
        setDrafting(null)
      } else if (onThisPage.current) router.push(BLOG_WRITER_WITH_OUTLINE)
      else offerToOpen(prompt)
      // Going back would show this list as it was, without "Post started".
      router.refresh()
    } catch (err) {
      if (statusOf(err) === 404) {
        toast.info(LIST_CHANGED)
        router.refresh()
      }
      // Without a status there was no whole answer, and the browser's own words for that help nobody.
      else toast.error(statusOf(err) ? messageOf(err) : GENERIC_ERROR)
      setDrafting(null)
    }
  }

  return (
    <DataTableCard>
      {/* Always on the page: a screen reader only says what changes in it. */}
      <p role="status" className="sr-only">
        {drafting && "Writing the outline"}
      </p>
      <DataTableToolbar className="sm:items-center">
        <select
          aria-label="Which questions to show"
          value={show}
          onChange={(e) => setShow(e.target.value)}
          className={SELECT}
        >
          <option value="study">To study next</option>
          <option value="dismissed">Dismissed</option>
        </select>
        {canDraft && !dismissed && shown.length > 0 && (
          <p className="text-sm text-muted-foreground">
            Each outline costs {costLabel(outlineCost(MOST_QUESTION_PASSAGES))}.
          </p>
        )}
      </DataTableToolbar>
      <DataTable>
        <DataTableHeader>
          <DataTableHead>Question</DataTableHead>
          <DataTableHead align="right" className="hidden xl:table-cell">
            Times asked
          </DataTableHead>
          <DataTableHead className="hidden xl:table-cell">First asked</DataTableHead>
          <DataTableHead className="hidden xl:table-cell">Last asked</DataTableHead>
          <DataTableHead className="hidden xl:table-cell">Status</DataTableHead>
          <DataTableHead align="right" className="max-md:hidden">
            <span className="sr-only">Actions</span>
          </DataTableHead>
        </DataTableHeader>
        <tbody>
          {shown.map((g) => (
            <GapRow key={g.id} gap={g} drafting={drafting} onDraft={canDraft ? draft : undefined} />
          ))}
          {shown.length === 0 && (
            <DataTableEmpty colSpan={6}>
              {dismissed ? (
                "Nothing dismissed."
              ) : gaps.length > 0 ? (
                "Nothing left to study. Everything on this list has been dismissed."
              ) : (
                <>
                  <p>
                    Nothing here yet. When you ask something your courses don&apos;t cover, it is added to this list.
                  </p>
                  <Link
                    href="/admin/study/ask"
                    className="mt-2 inline-flex min-h-11 items-center underline underline-offset-2 hover:text-primary md:min-h-0"
                  >
                    Ask a question
                  </Link>
                </>
              )}
            </DataTableEmpty>
          )}
        </tbody>
      </DataTable>
    </DataTableCard>
  )
}

/** He went to another page while it was being written. It is paid for, so it waits for him. */
function offerToOpen(outline: string) {
  toast.success("Your outline is ready.", {
    duration: Infinity,
    action: {
      label: "Open",
      onClick: () => {
        // Another one may have been written since.
        keepOutline(outline)
        // Not push: with the blog writer open already that would change nothing.
        location.assign(BLOG_WRITER_WITH_OUTLINE)
      },
    },
    cancel: { label: "Close", onClick: () => {} },
    // An open dialog takes the mouse away from everything else on the page.
    classNames: { toast: "pointer-events-auto", actionButton: TOAST_TAP, cancelButton: TOAST_TAP },
  })
}

function GapRow({
  gap,
  drafting,
  onDraft,
}: {
  gap: GapView
  drafting: string | null
  onDraft?: (id: string) => Promise<void>
}) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  // The row is here until the new list is. A second press in between would be refused.
  const [refreshing, startRefresh] = useTransition()
  const badge = <DataTableBadge tone={STATES[gap.status].tone}>{STATES[gap.status].says}</DataTableBadge>

  async function change(status: GapView["status"]) {
    setBusy(true)
    try {
      await studyApi(`${STUDY_API}/gaps/${gap.id}`, "PATCH", { status })
      if (status !== "dismissed") toast.success("Back on your list")
      else {
        toast.success("Dismissed", {
          action: { label: "Undo", onClick: () => void change(gap.status) },
          classNames: { actionButton: TOAST_TAP },
        })
      }
      startRefresh(() => router.refresh())
    } catch (err) {
      // It was changed in another tab, or the list is old.
      if (statusOf(err) === 404) {
        toast.info(LIST_CHANGED)
        startRefresh(() => router.refresh())
      } else toast.error(messageOf(err))
    } finally {
      setBusy(false)
    }
  }
  const writing = drafting === gap.id
  const button = { variant: "outline", className: TAP, disabled: busy || refreshing || writing } as const

  return (
    // On a phone the buttons are under the question: beside it there is no room for both.
    <DataTableRow className="max-md:block">
      <DataTableCell className="wrap-anywhere max-md:block">
        <p className="font-medium text-primary">{gap.question}</p>
        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground xl:hidden">
          {badge}
          <p>{gap.timesAsked === 1 ? "Asked once" : `Asked ${gap.timesAsked} times`}</p>
          <p>
            First asked <span className="whitespace-nowrap">{gap.firstAsked}</span>
          </p>
          <p>
            Last asked <span className="whitespace-nowrap">{gap.lastAsked}</span>
          </p>
        </div>
      </DataTableCell>
      <DataTableCell align="right" className="hidden xl:table-cell">
        {gap.timesAsked}
      </DataTableCell>
      <DataTableCell muted className="hidden whitespace-nowrap xl:table-cell">
        {gap.firstAsked}
      </DataTableCell>
      <DataTableCell muted className="hidden whitespace-nowrap xl:table-cell">
        {gap.lastAsked}
      </DataTableCell>
      <DataTableCell className="hidden whitespace-nowrap xl:table-cell">{badge}</DataTableCell>
      <DataTableCell align="right" className="max-md:block max-md:pt-0">
        <div className="flex justify-end gap-2">
          {gap.status === "dismissed" ? (
            <Button {...button} aria-label={`Put back ${gap.question}`} onClick={() => void change("open")}>
              <Undo2 /> Put back
            </Button>
          ) : (
            <>
              {onDraft && (
                <Button
                  // As wide as its longest words, so that nothing moves under a second press.
                  className={cn(TAP, "leading-tight max-md:flex-1 max-md:whitespace-normal md:min-w-45")}
                  disabled={button.disabled || drafting !== null}
                  aria-label={writing ? undefined : `Draft a post about ${gap.question}`}
                  onClick={() => void onDraft(gap.id)}
                >
                  {writing ? <LoaderCircle className="animate-spin" /> : <PenLine />}
                  {writing ? "Writing the outline" : "Draft a post"}
                </Button>
              )}
              <Button {...button} aria-label={`Dismiss ${gap.question}`} onClick={() => void change("dismissed")}>
                <X /> Dismiss
              </Button>
            </>
          )}
        </div>
      </DataTableCell>
    </DataTableRow>
  )
}
