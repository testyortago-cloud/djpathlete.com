import { notFound } from "next/navigation"
import { z } from "zod"
import { FolderUp } from "lucide-react"
import { requirePermission } from "@/lib/permissions/guard"
import { resolveAdminTenant } from "@/lib/tenancy/resolve"
import { getStudyCourse } from "@/lib/db/study-courses"
import { listStudyModules } from "@/lib/db/study-modules"
import { listStudyLessonsForCourse } from "@/lib/db/study-lessons"
import { listStudyFiles } from "@/lib/db/study-files"
import { listStudyPassageIds } from "@/lib/db/study-chunks"
import { getStudyOutput, resolveStudySources } from "@/lib/db/study-outputs"
import { CourseHeader } from "@/components/admin/study/CourseHeader"
import { CourseOverview } from "@/components/admin/study/CourseOverview"
import { CourseStructure } from "@/components/admin/study/CourseStructure"
import { StudyUploader } from "@/components/admin/study/StudyUploader"
import { toStudyFileView } from "@/lib/study/file-view"
import { toAudioView } from "@/lib/study/audio-view"
import { overviewChanges } from "@/lib/study/overview-changes"
import { groupPassages } from "@/lib/study/overview-plan"
import { citedIds, toOverviewView } from "@/lib/study/overview-view"
import { toReportView } from "@/lib/study/report-view"
import { processRefusal } from "@/lib/study/start-processing"
import { createServiceRoleClient } from "@/lib/supabase"

export const metadata = { title: "Course | Study | Admin | DJP Athlete" }

export default async function AdminStudyCoursePage({ params }: { params: Promise<{ id: string }> }) {
  await requirePermission("study")
  const { id } = await params
  // A malformed id would reach Postgres as a uuid cast error (a 500); it names no course, so it is a 404.
  if (!z.guid().safeParse(id).success) notFound()
  const { businessId } = await resolveAdminTenant()
  const course = await getStudyCourse(businessId, id)
  if (!course) notFound()
  const [modules, lessons, files, output, reportOutput, audioOutput] = await Promise.all([
    listStudyModules(businessId, id),
    listStudyLessonsForCourse(businessId, id),
    listStudyFiles(businessId, id),
    getStudyOutput(businessId, id, "overview"),
    getStudyOutput(businessId, id, "report"),
    getStudyOutput(businessId, id, "audio"),
  ])
  // While any of them is being written the page refreshes every 5 s, so nothing is compared until it is done.
  const writing = [output, reportOutput, audioOutput].some((o) => o?.status === "queued" || o?.status === "generating")
  const made = writing ? null : output?.content
  const madeReport = writing ? null : reportOutput?.content
  const [sources, reportSources, audioSources, passages] = await Promise.all([
    resolveStudySources(businessId, citedIds(output?.content ?? null)),
    resolveStudySources(businessId, citedIds(reportOutput?.content ?? null)),
    resolveStudySources(businessId, citedIds(audioOutput?.content ?? null)),
    made || madeReport ? listStudyPassageIds(createServiceRoleClient(), businessId, id) : [],
  ])
  const now = groupPassages({ modules, lessons, files }, passages)

  return (
    <div className="space-y-6">
      <CourseHeader
        course={course}
        fileCount={files.length}
        readableCount={files.filter((f) => !processRefusal(f)).length}
      />
      <CourseOverview
        courseId={course.id}
        courseTitle={course.title}
        overview={output && toOverviewView(output, sources)}
        changes={made ? overviewChanges(made.modules, now, modules) : []}
        report={reportOutput && toReportView(reportOutput, reportSources)}
        reportChanges={madeReport ? overviewChanges(madeReport.modules, now, modules) : []}
        audio={audioOutput && toAudioView(audioOutput, audioSources, reportOutput)}
      />
      <CourseStructure
        courseId={course.id}
        modules={modules.map(({ id, title }) => ({ id, title }))}
        lessons={lessons.map(({ id, module_id, title }) => ({ id, module_id, title }))}
        files={files.map(toStudyFileView)}
      />
      <div className="rounded-xl border border-border bg-white shadow-sm">
        <div className="border-b border-border px-6 py-4">
          <h2 className="flex items-center gap-2 text-base font-semibold text-primary">
            <FolderUp className="size-5 text-muted-foreground" aria-hidden="true" />
            Add files
          </h2>
          <p className="mt-1 max-w-xl text-sm text-muted-foreground">
            Files go into this course. A folder&apos;s folders become modules.
          </p>
        </div>
        <StudyUploader courseId={course.id} />
      </div>
    </div>
  )
}
