"use client"

// components/admin/study/CourseHeader.tsx — the top of a course page: title, where it came from, notes, body
// areas (each click saves), and deleting the whole course.
import { useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { ArrowLeft, BookOpenText, Check, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { ConfirmDelete, InlineText } from "@/components/admin/study/inline-controls"
import { AddArea } from "@/components/admin/study/OwnArea"
import { STUDY_API, messageOf, studyApi } from "@/components/admin/study/study-api"
import type { BodyArea, StudyBodyArea } from "@/lib/study/body-areas"
import type { StudyCourse } from "@/lib/db/study-courses"
import { cn } from "@/lib/utils"

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`

export function CourseHeader({
  course,
  fileCount,
  readableCount,
  areas,
  foundIn = [],
}: {
  course: StudyCourse
  fileCount: number
  /**
   * Files that "Read files" would send (readFilesSends in lib/study/start-processing.ts): uploaded or failed. A file
   * that could not be read is left out, and so is a Loom with no transcript yet; each has its own Try again or is read
   * when its transcript is pasted.
   */
  readableCount: number
  /** Every one the business has. */
  areas: BodyArea[]
  /**
   * The areas its files are about, as its passages say. Their buttons show pressed, and can't be switched off: the
   * course is under them whatever he presses. They are not saved into body_areas.
   */
  foundIn?: StudyBodyArea[]
}) {
  const router = useRouter()
  const [saved, setSaved] = useState(course)
  const [tagged, setTagged] = useState<StudyBodyArea[]>(course.body_areas)
  // One save at a time: two in flight can land out of order, and a failed first one would undo the second.
  const [savingAreas, setSavingAreas] = useState(false)
  const [reading, setReading] = useState(false)
  const url = `${STUDY_API}/courses/${course.id}`

  async function readFiles() {
    setReading(true)
    try {
      const { queued, failed } = await studyApi<{ queued: number; failed: number }>(`${url}/process`, "POST")
      const notStarted = failed
        ? ` ${plural(failed, "file")} couldn't start. Press Try again on ${failed === 1 ? "it" : "them"}.`
        : ""
      toast.success(
        queued
          ? `Reading ${plural(queued, "file")}…${notStarted}`
          : `Nothing to read${notStarted ? "." + notStarted : ""}`,
      )
      router.refresh() // the rows now say "Reading…", which starts the page's 5 s refresh
    } catch (err) {
      toast.error(messageOf(err))
    } finally {
      setReading(false)
    }
  }

  async function save(patch: Partial<Pick<StudyCourse, "title" | "source" | "notes">>) {
    await studyApi(url, "PATCH", patch)
    setSaved((prev) => ({ ...prev, ...patch }))
    toast.success("Saved")
  }

  async function toggle(code: StudyBodyArea) {
    const before = tagged
    const next = before.includes(code) ? before.filter((c) => c !== code) : [...before, code]
    setTagged(next)
    setSavingAreas(true)
    try {
      await studyApi(url, "PATCH", { body_areas: next })
      toast.success("Saved")
    } catch (err) {
      setTagged(before)
      toast.error(messageOf(err))
    } finally {
      setSavingAreas(false)
    }
  }

  return (
    <div className="space-y-4">
      <Link
        href="/admin/study"
        className="inline-flex min-h-11 items-center gap-1.5 text-sm text-muted-foreground hover:text-primary md:min-h-0"
      >
        <ArrowLeft className="size-4" aria-hidden="true" />
        All courses
      </Link>

      <div className="flex flex-wrap items-start justify-between gap-3">
        <h1 className="min-w-0 font-heading text-xl font-semibold text-primary sm:text-2xl">
          <InlineText label="Course name" value={saved.title} required onSave={(title) => save({ title })} />
        </h1>
        <div className="flex flex-wrap gap-2">
          {readableCount > 0 && (
            <Button size="sm" className="max-md:h-11" disabled={reading} onClick={() => void readFiles()}>
              <BookOpenText /> Read files
            </Button>
          )}
          <ConfirmDelete
            name="course"
            title="Delete this course?"
            description={
              fileCount === 0
                ? "This deletes the course. This can't be undone."
                : fileCount === 1
                  ? "This deletes the course and its file. This can't be undone."
                  : `This deletes the course and all ${plural(fileCount, "file")} in it. This can't be undone.`
            }
            onConfirm={async () => {
              await studyApi(url, "DELETE")
              toast.success("Course deleted")
              router.push("/admin/study")
              // The library may be in the router's cache (staleTimes.dynamic) and still list the course.
              router.refresh()
            }}
            trigger={
              <Button variant="outline" size="sm" className="max-md:h-11">
                <Trash2 /> Delete course
              </Button>
            }
          />
        </div>
      </div>

      <dl className="grid gap-3 text-sm sm:grid-cols-[8rem_1fr]">
        <dt className="text-muted-foreground">Where it&apos;s from</dt>
        <dd>
          <InlineText
            label="Where it's from"
            value={saved.source ?? ""}
            placeholder="Add where this course came from"
            onSave={(source) => save({ source })}
          />
        </dd>
        <dt className="text-muted-foreground">Notes</dt>
        <dd>
          <InlineText
            label="Notes"
            multiline
            value={saved.notes ?? ""}
            placeholder="Add notes"
            onSave={(notes) => save({ notes })}
          />
        </dd>
        <dt className="text-muted-foreground">Body areas</dt>
        <dd className="space-y-2">
          <div className="flex flex-wrap gap-2">
            {areas.map((a) => {
              const found = foundIn.includes(a.code)
              const under = found || tagged.includes(a.code)
              return (
                <button
                  key={a.code}
                  type="button"
                  aria-pressed={under}
                  aria-disabled={found || undefined}
                  title={found ? "Found in its files" : undefined}
                  disabled={savingAreas && !found}
                  onClick={() => {
                    if (!found) void toggle(a.code)
                  }}
                  className={cn(
                    "inline-flex items-center gap-1 rounded-full border px-3 py-1 text-xs font-medium transition-colors disabled:opacity-60 max-md:min-h-11",
                    under
                      ? "border-primary bg-primary text-white"
                      : "border-border bg-white text-primary hover:bg-surface",
                    found && "cursor-default",
                  )}
                >
                  {under && <Check className="size-3" aria-hidden="true" />}
                  {a.label}
                </button>
              )
            })}
            {/* He adds it here because this course is about it, whatever its files say. */}
            <AddArea
              className="h-auto rounded-full border-dashed px-3 py-1 text-xs max-md:min-h-11"
              onAdded={({ code }) => void toggle(code)}
            />
          </div>
          {foundIn.length > 0 && (
            <p className="text-muted-foreground">Study found these in its files. Press another area to add it.</p>
          )}
        </dd>
      </dl>
    </div>
  )
}
