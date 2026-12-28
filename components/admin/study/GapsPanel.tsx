"use client"

// components/admin/study/GapsPanel.tsx — the Gaps page's list: the questions that no course covers, what is left to
// study or what was dismissed, moving one between the two, and starting a post about one in the blog writer.
import { useEffect, useRef, useState, useTransition } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { Archive, ListTodo, LoaderCircle, PenLine, Trash2, Undo2, X } from "lucide-react"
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
import { GapBadge, timesAskedLine } from "@/components/admin/study/StateBadges"
import { useNextRow } from "@/components/admin/study/next-row"
import { ConfirmDelete } from "@/components/admin/study/inline-controls"
import {
  QUESTION_DELETED,
  QUESTION_GONE,
  STUDY_API,
  deleteQuestion,
  messageOf,
  refreshAfter,
  statusOf,
  studyApi,
} from "@/components/admin/study/study-api"
import { SWITCH_FRAME, TAB_OPEN, TAB_SHUT } from "@/components/admin/study/StudySwitch"
import { TAP } from "@/components/admin/study/WriteUpPanel"
import { costLabel, MOST_QUESTION_PASSAGES, outlineCost } from "@/lib/study/estimate"
import { BLOG_WRITER_WITH_OUTLINE, keepOutline } from "@/lib/study/outline-handover"
import type { GapView } from "@/lib/study/question-view"
import { cn } from "@/lib/utils"

const LIST_CHANGED = "This list has changed. Here is the new one."
const NOT_KEPT =
  "Your browser did not keep the outline, so it cannot be opened. Let this site store data, then press Draft a post again."
/**
 * No whole answer came back. As in Ask (CONNECTION_LOST), the server went on without us: the outline was most likely
 * made and the gap marked, but an outline is not kept anywhere, so the only way to it is to make it again.
 */
const OUTLINE_LOST = "The connection was lost before the outline came back. Press Draft a post again to make it again."
const CLOSES_POST = "This closes the post you have open, and what you did not save is lost. Open the new outline?"
/** Sonner's own buttons are 24 px high. */
const TOAST_TAP = "max-md:h-11! max-md:px-4!"
/** In the columns about asking, for a gap that a topic's page left. */
const NOT_ASKED = "–"
const LISTS = [
  { value: "study", label: "To study next", icon: ListTodo },
  { value: "dismissed", label: "Dismissed", icon: Archive },
] as const

/** `gaps` are in the order they are shown. `canDraft`: he may open the blog writer. */
export function GapsPanel({ gaps, canDraft }: { gaps: GapView[]; canDraft: boolean }) {
  const router = useRouter()
  const [show, setShow] = useState<(typeof LISTS)[number]["value"]>("study")
  /** The gap whose outline is being written. Only one at a time: each costs money. */
  const [drafting, setDrafting] = useState<string | null>(null)
  /** The open tab of the switch: where the keyboard goes when the last row has left. */
  const filter = useRef<HTMLButtonElement>(null)
  const toNextRow = useNextRow(filter)
  const onThisPage = useRef(false)
  useEffect(() => {
    onThisPage.current = true
    return () => void (onThisPage.current = false)
  }, [])
  const dismissed = show === "dismissed"
  const inList = (list: (typeof LISTS)[number]["value"]) =>
    gaps.filter((g) => (g.status === "dismissed") === (list === "dismissed"))
  const shown = inList(show)

  async function draft(id: string) {
    setDrafting(id)
    try {
      const { prompt } = await studyApi<{ prompt: string }>(`${STUDY_API}/gaps/${id}/outline`, "POST")
      // Not kept yet: he may have come back and started another one, and the blog writer opens the one kept last.
      if (!onThisPage.current) offerToOpen(prompt)
      else if (keepOutline(prompt)) router.push(BLOG_WRITER_WITH_OUTLINE)
      else {
        toast.error(NOT_KEPT)
        setDrafting(null)
      }
      // Going back would show this list as it was, without "Post started".
      router.refresh()
    } catch (err) {
      if (statusOf(err) === 404) {
        toast.info(LIST_CHANGED)
        router.refresh()
      } else if (statusOf(err)) toast.error(messageOf(err))
      else {
        // Without a status there was no whole answer. The gap may say "Post started" by now: show the list as it is,
        // once the server can be reached (a refresh without a connection would take the page away).
        toast.error(OUTLINE_LOST)
        void refreshAfter(router)
      }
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
        <div role="group" aria-label="Which questions to show" className={SWITCH_FRAME}>
          {LISTS.map(({ value, label, icon: Icon }) => {
            const open = value === show
            const count = inList(value).length
            return (
              <button
                key={value}
                ref={open ? filter : undefined}
                type="button"
                aria-pressed={open}
                aria-label={`${label}, ${count} ${count === 1 ? "question" : "questions"}`}
                onClick={() => setShow(value)}
                className={cn(
                  "inline-flex h-10 flex-1 items-center justify-center gap-2 rounded-md px-4 text-sm font-semibold transition-colors sm:flex-none",
                  open ? TAB_OPEN : TAB_SHUT,
                )}
              >
                <Icon className="size-4" aria-hidden="true" />
                {label}
                <DataTableBadge tone="info" className={cn("px-1.5", open && "bg-white")}>
                  {count}
                </DataTableBadge>
              </button>
            )
          })}
        </div>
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
          <DataTableHead align="right" className="max-md:hidden">
            <span className="sr-only">Actions</span>
          </DataTableHead>
        </DataTableHeader>
        <tbody>
          {shown.map((g) => (
            <GapRow
              key={g.id}
              gap={g}
              drafting={drafting}
              onDraft={canDraft ? draft : undefined}
              toNextRow={toNextRow}
            />
          ))}
          {shown.length === 0 && (
            <DataTableEmpty colSpan={5}>
              {dismissed ? (
                "Nothing dismissed."
              ) : gaps.length > 0 ? (
                "Nothing left to study. Everything on this list has been dismissed."
              ) : (
                <>
                  <p>
                    Nothing here yet. When you ask something your courses don&apos;t cover, it is added to this list. So
                    is a topic whose page can&apos;t say when to refer someone on.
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
      onClick: (event) => {
        // In the blog writer there may be a post or another outline that he is working on.
        if (!location.pathname.startsWith("/admin/blog/") || window.confirm(CLOSES_POST)) {
          // Not push: with the blog writer open already that would change nothing.
          if (keepOutline(outline)) return location.assign(BLOG_WRITER_WITH_OUTLINE)
          toast.error(NOT_KEPT)
        }
        // The message stays, and the outline with it.
        event.preventDefault()
      },
    },
    cancel: { label: "Close", onClick: () => {} },
    classNames: { actionButton: TOAST_TAP, cancelButton: TOAST_TAP },
  })
}

function GapRow({
  gap,
  drafting,
  onDraft,
  toNextRow,
}: {
  gap: GapView
  drafting: string | null
  onDraft?: (id: string) => Promise<void>
  toNextRow: ReturnType<typeof useNextRow>
}) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  // The row is here until the new list is. A second press in between would be refused.
  const [refreshing, startRefresh] = useTransition()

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
        {/* Every row on a tab is "To study" or "Dismissed", so only a started post says how it stands (audit G1). */}
        {gap.status === "drafted" && (
          <div className="mt-1">
            <GapBadge gap={gap} />
          </div>
        )}
        {gap.topicId ? (
          <p className="mt-1 text-xs text-muted-foreground">
            <Link
              href={`/admin/study/topics/${gap.topicId}`}
              className="inline-flex min-h-11 items-center underline underline-offset-2 hover:text-primary md:min-h-0"
            >
              From a topic&apos;s page
            </Link>
            , added <span className="whitespace-nowrap">{gap.firstAsked}</span>
          </p>
        ) : (
          <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground xl:hidden">
            <p>{timesAskedLine(gap)}</p>
            <p>
              First asked <span className="whitespace-nowrap">{gap.firstAsked}</span>
            </p>
            <p>
              Last asked <span className="whitespace-nowrap">{gap.lastAsked}</span>
            </p>
          </div>
        )}
      </DataTableCell>
      <DataTableCell align="right" className="hidden xl:table-cell">
        {gap.topicId ? NOT_ASKED : gap.timesAsked}
      </DataTableCell>
      <DataTableCell muted className="hidden whitespace-nowrap xl:table-cell">
        {gap.topicId ? NOT_ASKED : gap.firstAsked}
      </DataTableCell>
      <DataTableCell muted className="hidden whitespace-nowrap xl:table-cell">
        {gap.topicId ? NOT_ASKED : gap.lastAsked}
      </DataTableCell>
      <DataTableCell align="right" className="max-md:block max-md:pt-0">
        <div className="flex justify-end gap-2">
          {gap.status === "dismissed" ? (
            <>
              <Button
                {...button}
                name="put-back"
                aria-label={`Put back ${gap.question}`}
                onClick={(e) => {
                  toNextRow(e.currentTarget)
                  void change("open")
                }}
              >
                <Undo2 /> Put back
              </Button>
              {/* Off the Dismissed list only: Dismiss is the soft way off "To study next". Not for one that a topic's page
                  left: that page made again would add it again, as only this row says that he dismissed it. */}
              {!gap.topicId && (
                <ConfirmDelete
                  name="question"
                  title="Delete this question?"
                  description={`This deletes “${gap.question}” and its answer, from Ask too. This can't be undone.`}
                  onConfirm={async () => {
                    if (await deleteQuestion(gap.id)) toast.success(QUESTION_DELETED)
                    else toast.info(QUESTION_GONE)
                    startRefresh(() => router.refresh())
                  }}
                  trigger={
                    <Button {...button} aria-label={`Delete ${gap.question}`}>
                      <Trash2 /> Delete
                    </Button>
                  }
                />
              )}
            </>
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
              <Button
                {...button}
                name="dismiss"
                aria-label={`Dismiss ${gap.question}`}
                onClick={(e) => {
                  toNextRow(e.currentTarget)
                  void change("dismissed")
                }}
              >
                <X /> Dismiss
              </Button>
            </>
          )}
        </div>
      </DataTableCell>
    </DataTableRow>
  )
}
