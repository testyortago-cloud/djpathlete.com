"use client"

// components/admin/study/PasteTranscript.tsx — the box a Loom's transcript is pasted into, used on the course page
// and on the Loom's own file page.
import { useState } from "react"
import { toast } from "sonner"
import { ClipboardPaste, ExternalLink } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { messageOf } from "@/components/admin/study/study-api"
import { TAP } from "@/components/admin/study/WriteUpPanel"

/**
 * A Loom's transcript, pasted from Loom's transcript panel. The title names the Loom, so he knows which one to
 * open, and "Open in Loom" opens it when its address is known. The dialog primitive caps no height, so the dialog
 * caps its own and the text box scrolls instead of growing.
 */
export function PasteTranscript({
  label,
  name,
  sourceUrl,
  onSave,
}: {
  label: string
  name: string
  sourceUrl: string | null
  onSave: (text: string) => Promise<void>
}) {
  const [open, setOpen] = useState(false)
  const [text, setText] = useState("")
  const [saving, setSaving] = useState(false)

  async function save() {
    setSaving(true)
    try {
      await onSave(text)
      setOpen(false)
      setText("")
    } catch (err) {
      toast.error(messageOf(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <>
      <Button
        variant="outline"
        size="sm"
        className="max-md:h-11"
        aria-label={`${label}: ${name}`}
        onClick={() => setOpen(true)}
      >
        <ClipboardPaste className="size-4" /> {label}
      </Button>
      <Dialog open={open} onOpenChange={(o) => !saving && setOpen(o)}>
        <DialogContent className="flex max-h-[90vh] flex-col sm:max-w-2xl">
          {/* A long Loom name would run under the close button. */}
          <DialogHeader className="pr-8">
            <DialogTitle className="break-words">{`Paste the transcript of: ${name}`}</DialogTitle>
            <DialogDescription>
              Open the Loom, click Transcript, then click Copy. Paste it here and keep the times. If Copy is grey, log
              in to Loom first.
            </DialogDescription>
            {sourceUrl && (
              <a
                href={sourceUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex min-h-11 items-center gap-1 self-start text-sm font-medium text-primary hover:underline"
              >
                <ExternalLink className="size-4" aria-hidden="true" /> Open in Loom
              </a>
            )}
          </DialogHeader>
          <Textarea
            aria-label="Transcript"
            value={text}
            onChange={(e) => setText(e.target.value)}
            className="field-sizing-fixed h-[50vh] max-h-[50vh] min-h-0 resize-none overflow-y-auto font-mono text-xs"
          />
          <DialogFooter>
            <Button variant="outline" className={TAP} disabled={saving} onClick={() => setOpen(false)}>
              Cancel
            </Button>
            <Button className={TAP} disabled={saving || !text.trim()} onClick={() => void save()}>
              Save and read
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  )
}
