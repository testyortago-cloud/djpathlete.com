"use client"

// components/admin/study/CostDialog.tsx — the box in front of everything in Study that spends real money: it asks before
// anything is sent. It shows no price (the owner's choice, 29 December 2026). The cost is still looked up and sent back
// with the yes, so that the server can refuse a run that has become dearer since the box was opened.
import { useEffect, useState, type ReactNode } from "react"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { messageOf, statusOf, studyApi } from "@/components/admin/study/study-api"

/** Without an answer it may have started all the same, and a second one is paid for too. */
const lost = (slow: boolean) =>
  slow
    ? "The connection was lost, so we can't say if it worked. Wait a few minutes, refresh this page and look before you press it again."
    : "The connection was lost, so we can't say if it started. Once you are back online, refresh this page and look before you press it again."

type Cost = { estimate: { usd: number; label: string }; unreadFiles?: number; resumes?: boolean }

/** Mounted only while open, so each opening asks for the cost afresh. */
export function CostDialog<Answer>({
  title,
  question = "Do you want to go ahead?",
  costUrl,
  url,
  body,
  waiting,
  ready = true,
  children,
  onClose,
  onDone,
}: {
  /** Also what the button that starts it says. */
  title: string
  /** What the box asks. */
  question?: string
  /** GET: what it would cost, or why it cannot be made. */
  costUrl: string
  /** POST: starts it. It is sent the cost from `costUrl`, and whatever `body` adds. */
  url: string
  body?: (cost: Cost) => object
  /** Shown after the start, when the answer itself takes a while. */
  waiting?: string
  /** False while something in `children` still has to be filled in. */
  ready?: boolean
  /** What he fills in first. */
  children?: ReactNode
  onClose: () => void
  /** The answer, or why it was refused. */
  onDone: (answer: Answer | null, problem: string | null) => void
}) {
  const [cost, setCost] = useState<Cost | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  const [changed, setChanged] = useState<string | null>(null)
  const [sending, setSending] = useState(false)

  useEffect(() => {
    let closed = false
    studyApi<Cost>(costUrl, "GET").then(
      (c) => !closed && setCost(c),
      (err) => !closed && setProblem(messageOf(err)),
    )
    return () => {
      closed = true
    }
  }, [costUrl])

  async function start(accepted: Cost) {
    setSending(true)
    try {
      onDone(
        await studyApi<Answer>(url, "POST", { ...body?.(accepted), confirm: true, shownUsd: accepted.estimate.usd }),
        null,
      )
    } catch (err) {
      // It would cost more than when the box was opened: nothing was started. Say so and wait for another press.
      const now = (err as { data?: Partial<Cost> | null }).data
      if (now?.estimate) {
        setCost(now as Cost)
        setChanged(messageOf(err))
        setSending(false)
        return
      }
      onDone(null, statusOf(err) ? messageOf(err) : lost(!!waiting))
    }
  }

  const unread = cost?.unreadFiles ?? 0
  return (
    <Dialog open onOpenChange={(open) => !open && !sending && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{problem ?? (cost ? question : "One moment…")}</DialogDescription>
        </DialogHeader>
        {children}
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
        {sending && waiting && (
          <p role="status" className="rounded-lg bg-surface px-4 py-3 text-sm">
            {waiting}
          </p>
        )}
        <DialogFooter>
          <Button variant="outline" className="h-11 md:h-9" disabled={sending} onClick={onClose}>
            Cancel
          </Button>
          <Button
            className="h-11 md:h-9"
            disabled={sending || !cost || !ready}
            onClick={() => cost && void start(cost)}
          >
            {title}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
