"use client"

// components/admin/study/LineFlag.tsx — what is under a line of a write-up: where it came from and, inside a
// WriteUpFlagsContext, "This reads wrong". That marks the line and keeps a note with it; the text stays as it is.
import { createContext, useContext, useId, useState, type FormEvent } from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { Flag } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { SourceLinks } from "@/components/admin/study/SourceLinks"
import { STUDY_API, messageOf, refreshAfter, studyApi } from "@/components/admin/study/study-api"
import { TAP } from "@/components/admin/study/WriteUpPanel"
import type { WriteUpFlags } from "@/lib/db/study-line-flags"
import type { OverviewSource } from "@/lib/study/overview-view"
import { cn } from "@/lib/utils"
import { FLAG_NOTE_MAX } from "@/lib/validators/study"

/** The write-up that the lines inside it are of, and which are flagged. Null where a line cannot be: an answer in Ask. */
export const WriteUpFlagsContext = createContext<WriteUpFlags | null>(null)

export function LineFoot({ line: { text, sources } }: { line: { text: string; sources: OverviewSource[] } }) {
  const flags = useContext(WriteUpFlagsContext)
  if (!flags) return <SourceLinks sources={sources} />
  return (
    <div className="flex flex-wrap items-center gap-x-4 md:gap-y-1">
      <SourceLinks sources={sources} />
      {/* By its text: when the write-up is made again, an open box must not turn into one about another line. */}
      <LineFlag
        key={text}
        outputId={flags.outputId}
        text={text}
        flagged={text in flags.lines}
        note={flags.lines[text] ?? null}
      />
    </div>
  )
}

function LineFlag({
  outputId,
  text,
  flagged,
  note,
}: {
  outputId: string
  text: string
  flagged: boolean
  note: string | null
}) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const noteId = useId()
  const says = flagged ? "Flagged as wrong" : "This reads wrong"

  async function send(method: "PUT" | "DELETE", note?: string) {
    setBusy(true)
    try {
      await studyApi(`${STUDY_API}/outputs/${outputId}/flags`, method, { line: text, note })
      setOpen(false)
      toast.success(method === "PUT" ? "Flagged" : "Flag taken off")
    } catch (err) {
      // The box stays open, with what he typed.
      toast.error(messageOf(err))
    } finally {
      setBusy(false)
      // Refused or not, show the page as it is now: it may have been made again.
      void refreshAfter(router)
    }
  }
  function save(e: FormEvent<HTMLFormElement>) {
    e.preventDefault()
    void send("PUT", String(new FormData(e.currentTarget).get("note")))
  }

  return (
    <>
      <Dialog open={open} onOpenChange={setOpen}>
        {/* One button whether it is flagged or not, so that the keyboard is still on it when that changes. */}
        <DialogTrigger
          // The start of the line is enough to know it by: a paragraph of a report is long to listen to.
          aria-label={`${says}: ${text.length > 80 ? `${text.slice(0, 80)}…` : text}`}
          className={cn(
            "inline-flex min-h-11 items-center gap-1.5 rounded-md text-xs hover:text-primary focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary md:min-h-6",
            flagged ? "font-semibold text-primary" : "text-muted-foreground",
          )}
        >
          <Flag className={cn("size-3.5 shrink-0", flagged && "fill-current")} aria-hidden="true" />
          {says}
        </DialogTrigger>
        <DialogContent className="max-h-[90dvh] overflow-y-auto">
          <form onSubmit={save} className="grid gap-4">
            <DialogHeader className="text-left">
              <DialogTitle>This reads wrong</DialogTitle>
              <DialogDescription>
                This marks the line and keeps your note with it. It doesn&apos;t change the text.
              </DialogDescription>
            </DialogHeader>
            <blockquote className="border-l-4 border-border pl-3 text-sm wrap-anywhere">{text}</blockquote>
            <div className="space-y-2">
              <Label htmlFor={noteId}>What is wrong with it? (optional)</Label>
              <Textarea
                id={noteId}
                name="note"
                defaultValue={note ?? ""}
                maxLength={FLAG_NOTE_MAX}
                rows={3}
                disabled={busy}
              />
            </div>
            <DialogFooter>
              {flagged && (
                <Button
                  type="button"
                  variant="outline"
                  className={TAP}
                  disabled={busy}
                  onClick={() => void send("DELETE")}
                >
                  Take the flag off
                </Button>
              )}
              <Button type="submit" className={TAP} disabled={busy}>
                {flagged ? "Save" : "Flag this line"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
      {note && (
        <p className="basis-full rounded-md bg-accent/15 px-3 py-2 text-sm wrap-anywhere">
          <span className="font-medium">Your note:</span> {note}
        </p>
      )}
    </>
  )
}
