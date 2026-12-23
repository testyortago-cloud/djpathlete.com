"use client"

// components/admin/study/CourseStructure.tsx — a course's modules, their lessons and files, and the files that sit
// outside any module. Drag (or keyboard) to reorder modules and lessons; rename in place; move or delete a file.
import { Fragment, useState, type ReactNode } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from "@dnd-kit/core"
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from "@dnd-kit/sortable"
import { CSS } from "@dnd-kit/utilities"
import {
  ClipboardPaste,
  ExternalLink,
  File as FileIcon,
  FileText,
  FolderInput,
  GripVertical,
  Image as ImageIcon,
  Plus,
  RotateCcw,
  Video,
} from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Textarea } from "@/components/ui/textarea"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { DataTableBadge, type DataTableBadgeTone } from "@/components/ui/data-table"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { ConfirmDelete, InlineText } from "@/components/admin/study/inline-controls"
import { STUDY_API, messageOf, studyApi } from "@/components/admin/study/study-api"
import { FILE_NAME, formatSize } from "@/components/admin/study/StudyUploader"
import { TAP, useRefreshWhile } from "@/components/admin/study/WriteUpPanel"
import type { StudyFileStatus } from "@/lib/db/study-files"
import { needsTranscript, UPLOAD_STOPPED } from "@/lib/study/course-status"
import type { StudyFileView as StudyFile } from "@/lib/study/file-view"
import { cn } from "@/lib/utils"

type Mod = { id: string; title: string }
type Lesson = { id: string; module_id: string; title: string }

const STATUS: Record<StudyFileStatus, { label: string; tone: DataTableBadgeTone }> = {
  uploading: { label: "Uploading", tone: "neutral" },
  uploaded: { label: "Waiting to be read", tone: "info" },
  processing: { label: "Reading…", tone: "info" },
  ready: { label: "Ready", tone: "success" },
  unreadable: { label: "Couldn't read", tone: "warning" },
  failed: { label: "Failed", tone: "danger" },
}
/** An upload that died: only Delete helps, so it says so (UPLOAD_STOPPED). */
const STOPPED = { label: "Upload stopped", tone: "warning" } as const
/** A Loom with no transcript: only pasting one gets it read, so it is not "Waiting to be read". */
const NO_TRANSCRIPT = { label: "Needs a transcript", tone: "warning" } as const

const KIND_ICON = { pdf: FileText, document: FileIcon, image: ImageIcon, video: Video, loom: Video }

export function CourseStructure({
  courseId,
  modules: initialModules,
  lessons: initialLessons,
  files: initialFiles,
}: {
  courseId: string
  modules: Mod[]
  lessons: Lesson[]
  files: StudyFile[]
}) {
  const router = useRouter()
  const [modules, setModules] = useState(initialModules)
  const [lessons, setLessons] = useState(initialLessons)
  const [files, setFiles] = useState(initialFiles)
  // A server refresh (after an upload) hands new arrays: start again from them.
  const [seen, setSeen] = useState({ initialModules, initialLessons, initialFiles })
  if (
    seen.initialModules !== initialModules ||
    seen.initialLessons !== initialLessons ||
    seen.initialFiles !== initialFiles
  ) {
    setSeen({ initialModules, initialLessons, initialFiles })
    setModules(initialModules)
    setLessons(initialLessons)
    setFiles(initialFiles)
  }

  // While anything is being read, pull fresh statuses every 5 s; stop as soon as nothing is.
  useRefreshWhile(files.some((f) => f.status === "processing"))

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  )

  async function reorderModules({ active, over }: DragEndEvent) {
    if (!over || active.id === over.id) return
    const before = modules
    const next = arrayMove(
      before,
      before.findIndex((m) => m.id === active.id),
      before.findIndex((m) => m.id === over.id),
    )
    setModules(next)
    try {
      await studyApi(`${STUDY_API}/courses/${courseId}/modules`, "PUT", { ids: next.map((m) => m.id) })
    } catch (err) {
      setModules(before)
      toast.error(messageOf(err))
    }
  }

  async function reorderLessons(moduleId: string, { active, over }: DragEndEvent) {
    if (!over || active.id === over.id) return
    const before = lessons
    const mine = before.filter((l) => l.module_id === moduleId)
    const moved = arrayMove(
      mine,
      mine.findIndex((l) => l.id === active.id),
      mine.findIndex((l) => l.id === over.id),
    )
    setLessons([...before.filter((l) => l.module_id !== moduleId), ...moved])
    try {
      await studyApi(`${STUDY_API}/modules/${moduleId}/lessons`, "PUT", { ids: moved.map((l) => l.id) })
      router.refresh() // the files' order changed, so the overview may be out of date: the page works that out
    } catch (err) {
      setLessons(before)
      toast.error(messageOf(err))
    }
  }

  async function addModule(title: string) {
    const { module } = await studyApi<{ module: Mod }>(`${STUDY_API}/courses/${courseId}/modules`, "POST", { title })
    setModules((prev) => [...prev, module])
  }

  async function addLesson(moduleId: string, title: string) {
    const { lesson } = await studyApi<{ lesson: Lesson }>(`${STUDY_API}/modules/${moduleId}/lessons`, "POST", { title })
    setLessons((prev) => [...prev, lesson])
  }

  async function renameModule(id: string, title: string) {
    await studyApi(`${STUDY_API}/modules/${id}`, "PATCH", { title })
    setModules((prev) => prev.map((m) => (m.id === id ? { ...m, title } : m)))
  }

  async function renameLesson(id: string, title: string) {
    await studyApi(`${STUDY_API}/lessons/${id}`, "PATCH", { title })
    setLessons((prev) => prev.map((l) => (l.id === id ? { ...l, title } : l)))
  }

  // Mirrors the database: a module's lessons go with it and its files lose both links; a lesson's files keep
  // their module (migration 00304's ON DELETE rules).
  async function deleteModule(id: string) {
    await studyApi(`${STUDY_API}/modules/${id}`, "DELETE")
    setModules((prev) => prev.filter((m) => m.id !== id))
    setLessons((prev) => prev.filter((l) => l.module_id !== id))
    setFiles((prev) => prev.map((f) => (f.module_id === id ? { ...f, module_id: null, lesson_id: null } : f)))
    toast.success("Module deleted")
    router.refresh() // as after reordering lessons
  }

  async function deleteLesson(id: string) {
    await studyApi(`${STUDY_API}/lessons/${id}`, "DELETE")
    setLessons((prev) => prev.filter((l) => l.id !== id))
    setFiles((prev) => prev.map((f) => (f.lesson_id === id ? { ...f, lesson_id: null } : f)))
    toast.success("Lesson deleted")
    router.refresh() // as after reordering lessons
  }

  async function deleteFile(id: string) {
    await studyApi(`${STUDY_API}/files/${id}`, "DELETE")
    setFiles((prev) => prev.filter((f) => f.id !== id))
    toast.success("File deleted")
    router.refresh() // the header's file count
  }

  async function moveFile(id: string, module_id: string | null, lesson_id: string | null) {
    try {
      await studyApi(`${STUDY_API}/files/${id}`, "PATCH", { module_id, lesson_id })
      setFiles((prev) => prev.map((f) => (f.id === id ? { ...f, module_id, lesson_id } : f)))
      toast.success("Moved")
      router.refresh() // as after reordering lessons
    } catch (err) {
      toast.error(messageOf(err))
    }
  }

  async function retryFile(id: string) {
    try {
      await studyApi(`${STUDY_API}/files/${id}/process`, "POST")
      setFiles((prev) => prev.map((f) => (f.id === id ? { ...f, status: "processing", status_reason: null } : f)))
    } catch (err) {
      toast.error(messageOf(err))
    }
  }

  async function saveTranscript(id: string, text: string) {
    await studyApi(`${STUDY_API}/files/${id}/transcript`, "PUT", { text })
    // "Reading…" starts the page's 5 s refresh, which picks up the result.
    setFiles((prev) => prev.map((f) => (f.id === id ? { ...f, status: "processing", status_reason: null } : f)))
  }

  const fileRow = (f: StudyFile) => (
    <FileRow
      key={f.id}
      file={f}
      href={`/admin/study/courses/${courseId}/files/${f.id}`}
      modules={modules}
      lessons={lessons}
      onMove={(m, l) => void moveFile(f.id, m, l)}
      onDelete={() => deleteFile(f.id)}
      onRetry={() => retryFile(f.id)}
      onTranscript={(text) => saveTranscript(f.id, text)}
    />
  )
  const loose = files.filter((f) => !f.module_id)

  return (
    <div className="space-y-4">
      <DndContext id="study-modules" sensors={sensors} collisionDetection={closestCenter} onDragEnd={reorderModules}>
        <SortableContext items={modules.map((m) => m.id)} strategy={verticalListSortingStrategy}>
          {modules.map((m) => {
            const mine = lessons.filter((l) => l.module_id === m.id)
            return (
              <Sortable
                key={m.id}
                id={m.id}
                label={m.title}
                // The page of a body area links here. It stops below the bar at the top.
                anchor={`module-${m.id}`}
                className="scroll-mt-20 rounded-xl border border-border bg-white shadow-sm"
              >
                {(handle) => (
                  <>
                    <div className="flex items-center gap-2 border-b border-border px-4 py-3 max-md:py-1">
                      {handle}
                      <div className="min-w-0 flex-1 font-semibold text-primary">
                        <InlineText
                          label="Module name"
                          value={m.title}
                          required
                          onSave={(t) => renameModule(m.id, t)}
                        />
                      </div>
                      <ConfirmDelete
                        name={m.title}
                        title="Delete this module?"
                        description="This deletes the module and its lessons. Files in it move to 'Not in a module'."
                        onConfirm={() => deleteModule(m.id)}
                      />
                    </div>
                    <div className="space-y-3 p-4">
                      <DndContext
                        id={`study-lessons-${m.id}`}
                        sensors={sensors}
                        collisionDetection={closestCenter}
                        onDragEnd={(e) => void reorderLessons(m.id, e)}
                      >
                        <SortableContext items={mine.map((l) => l.id)} strategy={verticalListSortingStrategy}>
                          {mine.map((l) => (
                            <Sortable key={l.id} id={l.id} label={l.title} className="rounded-lg border border-border">
                              {(lessonHandle) => (
                                <>
                                  <div className="flex items-center gap-2 px-3 py-2 max-md:py-1">
                                    {lessonHandle}
                                    <div className="min-w-0 flex-1 text-sm font-medium text-primary">
                                      <InlineText
                                        label="Lesson name"
                                        value={l.title}
                                        required
                                        onSave={(t) => renameLesson(l.id, t)}
                                      />
                                    </div>
                                    <ConfirmDelete
                                      name={l.title}
                                      title="Delete this lesson?"
                                      description="Files in it stay in the module."
                                      onConfirm={() => deleteLesson(l.id)}
                                    />
                                  </div>
                                  <FileList>{files.filter((f) => f.lesson_id === l.id).map(fileRow)}</FileList>
                                </>
                              )}
                            </Sortable>
                          ))}
                        </SortableContext>
                      </DndContext>
                      <FileList>{files.filter((f) => f.module_id === m.id && !f.lesson_id).map(fileRow)}</FileList>
                      <AddByName label="Add lesson" onAdd={(t) => addLesson(m.id, t)} />
                    </div>
                  </>
                )}
              </Sortable>
            )
          })}
        </SortableContext>
      </DndContext>

      <AddByName label="Add module" onAdd={addModule} />

      <div className="rounded-xl border border-border bg-white shadow-sm">
        <h3 className="border-b border-border px-4 py-3 font-semibold text-primary">Not in a module</h3>
        {loose.length ? (
          <FileList>{loose.map(fileRow)}</FileList>
        ) : (
          <p className="px-4 py-3 text-sm text-muted-foreground">
            {files.length ? "Every file is in a module." : "No files yet. Add them below."}
          </p>
        )}
      </div>
    </div>
  )
}

/** A drag-to-reorder row. The handle is a button, so the keyboard can pick it up (Space) and move it (arrows). */
function Sortable({
  id,
  label,
  anchor,
  className,
  children,
}: {
  id: string
  label: string
  /** Its id on the page. */
  anchor?: string
  className?: string
  children: (handle: ReactNode) => ReactNode
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id })
  return (
    <div
      ref={setNodeRef}
      id={anchor}
      style={{ transform: CSS.Transform.toString(transform), transition, opacity: isDragging ? 0.6 : 1 }}
      className={className}
    >
      {children(
        <button
          type="button"
          aria-label={`Drag ${label} to reorder`}
          className="cursor-grab touch-none rounded p-1 text-muted-foreground hover:bg-surface active:cursor-grabbing max-md:-ml-3 max-md:p-3.5"
          {...attributes}
          {...listeners}
        >
          <GripVertical className="size-4" aria-hidden="true" />
        </button>,
      )}
    </div>
  )
}

function FileList({ children }: { children: ReactNode[] }) {
  if (!children.length) return null
  return <ul className="divide-y divide-border border-t border-border">{children}</ul>
}

function FileRow({
  file,
  href,
  modules,
  lessons,
  onMove,
  onDelete,
  onRetry,
  onTranscript,
}: {
  file: StudyFile
  /** The source viewer; linked only once the file has been read. */
  href: string
  modules: Mod[]
  lessons: Lesson[]
  onMove: (moduleId: string | null, lessonId: string | null) => void
  onDelete: () => Promise<void>
  onRetry: () => Promise<void>
  /** A Loom's pasted transcript: saved, then the file is read. Throws the route's message on failure. */
  onTranscript: (text: string) => Promise<void>
}) {
  const [retrying, setRetrying] = useState(false)
  const failed = file.status === "failed" || file.status === "unreadable"
  const isLoom = file.kind === "loom"
  const pasteLabel = !isLoom
    ? null
    : file.status === "uploaded"
      ? "Paste the transcript"
      : failed || file.status === "ready"
        ? "Paste again"
        : null
  const Icon = KIND_ICON[file.kind] ?? FileIcon
  const status = file.upload_stopped ? STOPPED : needsTranscript(file) ? NO_TRANSCRIPT : STATUS[file.status]
  const showReason = file.upload_stopped
    ? UPLOAD_STOPPED
    : (file.status === "failed" || file.status === "unreadable") && file.status_reason
  return (
    // On a phone the name has the first line to itself; the rest goes under it.
    <li className="flex items-center gap-3 px-4 py-2 text-sm max-sm:flex-wrap">
      <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      {file.status === "ready" ? (
        <Link href={href} className={`${FILE_NAME} text-primary underline-offset-2 hover:underline max-md:py-3`}>
          {file.original_name}
        </Link>
      ) : (
        <span className={FILE_NAME}>{file.original_name}</span>
      )}
      {file.size_bytes ? <span className="text-xs text-muted-foreground">{formatSize(file.size_bytes)}</span> : null}
      <span className="flex items-center gap-2">
        <DataTableBadge tone={status.tone}>{status.label}</DataTableBadge>
        {showReason && <span className="text-xs text-muted-foreground">{showReason}</span>}
      </span>
      {isLoom && file.source_url && (
        <a
          href={file.source_url}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 text-xs text-muted-foreground hover:text-primary max-md:min-h-11"
        >
          <ExternalLink className="size-3.5" aria-hidden="true" /> Open in Loom
        </a>
      )}
      {pasteLabel && <PasteTranscript label={pasteLabel} name={file.original_name} onSave={onTranscript} />}
      {/* A failed Loom has its transcript saved, so Try again re-reads it. */}
      {failed && (
        <Button
          variant="outline"
          size="sm"
          className="max-md:h-11"
          aria-label={`Try again: ${file.original_name}`}
          disabled={retrying}
          onClick={async () => {
            setRetrying(true)
            try {
              await onRetry()
            } finally {
              setRetrying(false)
            }
          }}
        >
          <RotateCcw className="size-4" /> Try again
        </Button>
      )}
      <span className="flex items-center gap-3 max-sm:ml-auto">
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              size="sm"
              aria-label={`Move ${file.original_name}`}
              className="text-muted-foreground max-md:h-11"
            >
              <FolderInput className="size-4" /> Move to…
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="max-h-80 overflow-y-auto max-md:[&_[role=menuitem]]:min-h-11">
            {modules.map((m) => (
              <Fragment key={m.id}>
                <DropdownMenuItem onSelect={() => onMove(m.id, null)}>{m.title}</DropdownMenuItem>
                {lessons
                  .filter((l) => l.module_id === m.id)
                  .map((l) => (
                    <DropdownMenuItem
                      key={l.id}
                      className="pl-6"
                      aria-label={`${l.title} in ${m.title}`}
                      onSelect={() => onMove(m.id, l.id)}
                    >
                      {l.title}
                    </DropdownMenuItem>
                  ))}
              </Fragment>
            ))}
            {modules.length > 0 && <DropdownMenuSeparator />}
            <DropdownMenuItem onSelect={() => onMove(null, null)}>Not in a module</DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
        <ConfirmDelete
          name={file.original_name}
          title="Delete this file?"
          description="This deletes the file. This can't be undone."
          onConfirm={onDelete}
        />
      </span>
    </li>
  )
}

/**
 * A Loom's transcript, pasted from Loom's transcript panel. The dialog primitive caps no height, so the dialog
 * caps its own and the text box scrolls instead of growing.
 */
function PasteTranscript({
  label,
  name,
  onSave,
}: {
  label: string
  name: string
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
          <DialogHeader>
            <DialogTitle>Paste the transcript</DialogTitle>
            <DialogDescription>
              Open the Loom, click Transcript, select all the text and copy it here. Keep the times.
            </DialogDescription>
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

/** "Add module" / "Add lesson": a button that turns into a name box. */
function AddByName({ label, onAdd }: { label: string; onAdd: (title: string) => Promise<void> }) {
  const [open, setOpen] = useState(false)
  const [name, setName] = useState("")
  const [busy, setBusy] = useState(false)

  async function submit() {
    const title = name.trim()
    if (!title) return
    setBusy(true)
    try {
      await onAdd(title)
      setName("")
      setOpen(false)
    } catch (err) {
      toast.error(messageOf(err))
    } finally {
      setBusy(false)
    }
  }

  if (!open) {
    return (
      <Button variant="outline" size="sm" className="max-md:h-11" onClick={() => setOpen(true)}>
        <Plus /> {label}
      </Button>
    )
  }
  return (
    <form
      className="flex max-w-md gap-2 max-sm:flex-wrap"
      onSubmit={(e) => {
        e.preventDefault()
        void submit()
      }}
    >
      <Input
        autoFocus
        className={cn(TAP, "max-sm:basis-full")}
        aria-label={`${label}: name`}
        placeholder="Name"
        value={name}
        onChange={(e) => setName(e.target.value)}
      />
      <Button type="submit" size="sm" className="max-md:h-11" disabled={busy || !name.trim()}>
        {label}
      </Button>
      <Button type="button" variant="ghost" size="sm" className="max-md:h-11" onClick={() => setOpen(false)}>
        Cancel
      </Button>
    </form>
  )
}
