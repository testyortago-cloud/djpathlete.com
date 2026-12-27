import { ArrowLeft } from "lucide-react"
import Link from "next/link"
import { notFound } from "next/navigation"
import { z } from "zod"
import { Arrange } from "@/components/admin/study/Arrange"
import { listStudyFirstPassages } from "@/lib/db/study-chunks"
import { getStudyCourse } from "@/lib/db/study-courses"
import { listStudyFiles } from "@/lib/db/study-files"
import { listStudyLessonsForCourse } from "@/lib/db/study-lessons"
import { listStudyModules } from "@/lib/db/study-modules"
import { requirePermission } from "@/lib/permissions/guard"
import { createServiceRoleClient } from "@/lib/supabase"
import { resolveAdminTenant } from "@/lib/tenancy/resolve"

export const metadata = { title: "Organize a course | Study | Admin | DJP Athlete" }

/** A lesson belongs to its module, so its files don't move here, and its module can't be removed. */
const staysLine = (lessons: number, files: number) =>
  `${lessons} ${lessons === 1 ? "lesson" : "lessons"} with ${files} ${files === 1 ? "file" : "files"}. ${lessons === 1 ? "It stays" : "They stay"} in this module.`

/** A picture is called "1785189734852.jpg" or "Screenshot 2026-08-02", so its first words say which one it is. */
const FIRST_WORDS = 90
const firstWords = (text = "") => {
  const line = text.replace(/\s+/g, " ").trim()
  return line.length > FIRST_WORDS ? `${line.slice(0, FIRST_WORDS).trimEnd()}…` : line || undefined
}

export default async function AdminStudyCourseOrganizePage({ params }: { params: Promise<{ id: string }> }) {
  await requirePermission("study")
  const { id } = await params
  if (!z.guid().safeParse(id).success) notFound()
  const { businessId } = await resolveAdminTenant()
  const course = await getStudyCourse(businessId, id)
  if (!course) notFound()
  const [modules, lessons, files, passages] = await Promise.all([
    listStudyModules(businessId, id),
    listStudyLessonsForCourse(businessId, id),
    listStudyFiles(businessId, id),
    listStudyFirstPassages(createServiceRoleClient(), businessId, id),
  ])
  const free = files.filter((f) => !f.lesson_id)
  const back = `/admin/study/courses/${id}`

  return (
    <div className="space-y-4">
      <Link
        href={back}
        className="inline-flex min-h-11 items-center gap-1.5 text-sm text-muted-foreground hover:text-primary md:min-h-0"
      >
        <ArrowLeft className="size-4 shrink-0" aria-hidden="true" />
        {course.title}
      </Link>
      <div>
        <h1 className="font-heading text-xl font-semibold text-primary sm:text-2xl">Organize this course</h1>
        <p className="mt-1 max-w-xl text-sm text-muted-foreground">
          Put its files in modules. Drag a file to a module, or press Move next to it.
        </p>
      </div>
      {free.length > 0 ? (
        <Arrange
          courseId={id}
          items={free.map((f) => ({
            id: f.id,
            name: f.original_name,
            under: f.kind === "image" ? firstWords(passages.find((p) => p.file_id === f.id)?.text) : undefined,
          }))}
          start={{
            groups: modules.map((m) => {
              const own = lessons.filter((l) => l.module_id === m.id).length
              const inLessons = files.filter((f) => f.module_id === m.id && f.lesson_id).length
              return { id: m.id, title: m.title, stays: own ? staysLine(own, inLessons) : undefined }
            }),
            place: Object.fromEntries(free.map((f) => [f.id, f.module_id])),
          }}
          back={back}
        />
      ) : (
        <p className="rounded-xl border border-border bg-white px-4 py-3 text-sm text-muted-foreground shadow-sm">
          {files.length
            ? "Every file of this course is in a lesson, so there is nothing to sort here."
            : "This course has no files yet. Add some on its page first."}
        </p>
      )}
    </div>
  )
}
