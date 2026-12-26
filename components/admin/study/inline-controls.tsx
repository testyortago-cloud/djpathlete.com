"use client"

// components/admin/study/inline-controls.tsx — click-to-edit text and a plain "are you sure?" delete, shared by the
// course header and the course structure.
import { useRef, useState, type ReactNode } from "react"
import { toast } from "sonner"
import { Pencil, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog"
import { messageOf } from "@/components/admin/study/study-api"
import { TAP } from "@/components/admin/study/WriteUpPanel"
import { cn } from "@/lib/utils"

/**
 * Shows the value and a pencil; a click turns it into a box. Enter (or leaving the box) saves, Escape cancels.
 * `onSave` throws the route's error, which is shown, and what he typed stays in the box. `required` refuses an empty
 * value without asking.
 */
export function InlineText({
  value,
  label,
  onSave,
  placeholder,
  multiline,
  required,
  className,
}: {
  value: string
  label: string
  onSave: (next: string) => Promise<void>
  placeholder?: string
  multiline?: boolean
  required?: boolean
  className?: string
}) {
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(value)
  const [saving, setSaving] = useState(false)
  // The box is open again because it could not be saved. He may be in another box by then, so it leaves the focus there.
  const [refused, setRefused] = useState(false)
  // A browser blurs a focused box as it is removed, and that blur still holds the typed text: Escape must win.
  const cancelled = useRef(false)

  function cancel() {
    cancelled.current = true
    setDraft(value)
    setEditing(false)
  }

  async function commit() {
    if (cancelled.current) return
    const next = draft.trim()
    setEditing(false)
    if (next === value.trim() || (required && !next)) return setDraft(value)
    setSaving(true)
    try {
      await onSave(next)
    } catch (err) {
      setRefused(true)
      setEditing(true)
      toast.error(messageOf(err))
    } finally {
      setSaving(false)
    }
  }

  if (editing) {
    const common = {
      autoFocus: !refused,
      "aria-invalid": refused, // the red edge, until it is saved
      "aria-label": label,
      value: draft,
      placeholder,
      onChange: (e: { target: { value: string } }) => setDraft(e.target.value),
      onBlur: () => void commit(),
    }
    return multiline ? (
      <Textarea
        {...common}
        rows={3}
        onKeyDown={(e) => {
          if (e.key === "Escape") cancel()
        }}
      />
    ) : (
      <Input
        {...common}
        className={TAP}
        onKeyDown={(e) => {
          if (e.key === "Enter") e.currentTarget.blur()
          if (e.key === "Escape") cancel()
        }}
      />
    )
  }

  return (
    <button
      type="button"
      aria-label={`${label}: ${value || "empty"}. Click to change.`}
      disabled={saving}
      onClick={() => {
        cancelled.current = false
        setRefused(false)
        setDraft(value)
        setEditing(true)
      }}
      className={cn(
        // As wide as its place plus the two margins: at `max-w-full` a name was 8 px short and broke in two.
        "group inline-flex max-w-[calc(100%+0.5rem)] items-center gap-1.5 rounded-md px-1 -mx-1 text-left hover:bg-surface max-md:min-h-11",
        className,
      )}
    >
      <span className={cn("min-w-0 whitespace-pre-wrap break-words", !value && "text-muted-foreground")}>
        {saving ? draft : value || placeholder}
      </span>
      <Pencil className="size-3.5 shrink-0 text-muted-foreground group-hover:text-primary" aria-hidden="true" />
    </button>
  )
}

/** A bin button that asks first. `onConfirm` throws the route's error, which is shown. */
export function ConfirmDelete({
  name,
  title,
  description,
  onConfirm,
  trigger,
  action = "Delete",
}: {
  name: string
  title: string
  description: ReactNode
  onConfirm: () => Promise<void>
  trigger?: ReactNode
  /** What the button that does it says. */
  action?: string
}) {
  const [busy, setBusy] = useState(false)
  return (
    <AlertDialog>
      <AlertDialogTrigger asChild>
        {trigger ?? (
          <Button
            variant="ghost"
            size="icon"
            aria-label={`Delete ${name}`}
            className="size-8 text-muted-foreground max-md:size-11"
          >
            <Trash2 className="size-4" />
          </Button>
        )}
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel className={TAP}>Cancel</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            className={TAP}
            disabled={busy}
            onClick={async () => {
              setBusy(true)
              try {
                await onConfirm()
              } catch (err) {
                toast.error(messageOf(err))
              } finally {
                setBusy(false)
              }
            }}
          >
            {action}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
