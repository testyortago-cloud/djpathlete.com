"use client"

// components/admin/study/GapsPanel.tsx — the Gaps page's list: the questions that no course covers, what is left to
// study or what was dismissed, and moving one between the two.
import { useState, useTransition } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { Undo2, X } from "lucide-react"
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
import { STUDY_API, messageOf, statusOf, studyApi } from "@/components/admin/study/study-api"
import { SELECT, TAP } from "@/components/admin/study/WriteUpPanel"
import type { GapView } from "@/lib/study/question-view"

const STATES: Record<GapView["status"], { says: string; tone: "success" | "info" | "neutral" }> = {
  open: { says: "To study", tone: "info" },
  drafted: { says: "Post started", tone: "success" },
  dismissed: { says: "Dismissed", tone: "neutral" },
}

/** `gaps` are in the order they are shown. */
export function GapsPanel({ gaps }: { gaps: GapView[] }) {
  const [show, setShow] = useState("study")
  const dismissed = show === "dismissed"
  const shown = gaps.filter((g) => (g.status === "dismissed") === dismissed)

  return (
    <DataTableCard>
      <DataTableToolbar>
        <select
          aria-label="Which questions to show"
          value={show}
          onChange={(e) => setShow(e.target.value)}
          className={SELECT}
        >
          <option value="study">To study next</option>
          <option value="dismissed">Dismissed</option>
        </select>
      </DataTableToolbar>
      <DataTable>
        <DataTableHeader>
          <DataTableHead>Question</DataTableHead>
          <DataTableHead align="right" className="hidden md:table-cell">
            Times asked
          </DataTableHead>
          <DataTableHead className="hidden md:table-cell">First asked</DataTableHead>
          <DataTableHead className="hidden md:table-cell">Last asked</DataTableHead>
          <DataTableHead className="hidden md:table-cell">Status</DataTableHead>
          <DataTableHead align="right">
            <span className="sr-only">Dismiss or put back</span>
          </DataTableHead>
        </DataTableHeader>
        <tbody>
          {shown.map((g) => (
            <GapRow key={g.id} gap={g} />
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

function GapRow({ gap }: { gap: GapView }) {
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
          // Sonner's own is 24 px high.
          classNames: { actionButton: "max-md:h-11! max-md:px-4!" },
        })
      }
      startRefresh(() => router.refresh())
    } catch (err) {
      // It was changed in another tab, or the list is old.
      if (statusOf(err) === 404) {
        toast.info("This list has changed. Here is the new one.")
        startRefresh(() => router.refresh())
      } else toast.error(messageOf(err))
    } finally {
      setBusy(false)
    }
  }
  const button = { variant: "outline", className: TAP, disabled: busy || refreshing } as const

  return (
    <DataTableRow>
      <DataTableCell className="wrap-anywhere">
        <p className="font-medium text-primary">{gap.question}</p>
        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground md:hidden">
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
      <DataTableCell align="right" className="hidden md:table-cell">
        {gap.timesAsked}
      </DataTableCell>
      <DataTableCell muted className="hidden whitespace-nowrap md:table-cell">
        {gap.firstAsked}
      </DataTableCell>
      <DataTableCell muted className="hidden whitespace-nowrap md:table-cell">
        {gap.lastAsked}
      </DataTableCell>
      <DataTableCell className="hidden whitespace-nowrap md:table-cell">{badge}</DataTableCell>
      <DataTableCell align="right">
        <div className="flex flex-col justify-end gap-2 md:flex-row">
          {gap.status === "dismissed" ? (
            <Button {...button} aria-label={`Put back ${gap.question}`} onClick={() => void change("open")}>
              <Undo2 /> Put back
            </Button>
          ) : (
            <Button {...button} aria-label={`Dismiss ${gap.question}`} onClick={() => void change("dismissed")}>
              <X /> Dismiss
            </Button>
          )}
        </div>
      </DataTableCell>
    </DataTableRow>
  )
}
