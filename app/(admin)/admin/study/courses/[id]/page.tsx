import { notFound } from "next/navigation"
import { z } from "zod"
import { FolderUp } from "lucide-react"
import { requirePermission } from "@/lib/permissions/guard"
import { resolveAdminTenant } from "@/lib/tenancy/resolve"
import { getStudyCourse, listStudyCourses } from "@/lib/db/study-courses"
import { listStudyModules } from "@/lib/db/study-modules"
import { listStudyLessonsForCourse } from "@/lib/db/study-lessons"
import { listStudyFiles, listStudyFileSummaries } from "@/lib/db/study-files"
import { listStudyAreas } from "@/lib/db/study-areas"
import { listStudyPassageAreas, listStudyPassageIds } from "@/lib/db/study-chunks"
import { getStudyOutput, listTopicIdsFromCourse, resolveStudySources } from "@/lib/db/study-outputs"
import { getStudyLineFlags } from "@/lib/db/study-line-flags"
import { listStudyTopics } from "@/lib/db/study-topics"
import { CourseHeader } from "@/components/admin/study/CourseHeader"
import { CourseOverview } from "@/components/admin/study/CourseOverview"
import { CourseStructure } from "@/components/admin/study/CourseStructure"
import { CourseTopics } from "@/components/admin/study/CourseTopics"
import { GoToPlace } from "@/components/admin/study/GoToPlace"
import { StudyUploader } from "@/components/admin/study/StudyUploader"
import { foundAreas } from "@/lib/study/areas"
import { fileNeedsHim } from "@/lib/study/course-status"
import { toStudyFileView } from "@/lib/study/file-view"
import { toAudioView } from "@/lib/study/audio-view"
import { overviewChanges } from "@/lib/study/overview-changes"
import { groupPassages } from "@/lib/study/overview-plan"
import { citedIds, toOverviewView } from "@/lib/study/overview-view"
import { toReportView } from "@/lib/study/report-view"
import { ownFiles } from "@/lib/study/own-files"
import { readFilesSends } from "@/lib/study/start-processing"
import { topicsOfCourse } from "@/lib/study/topic-view"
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
  const [
    modules,
    lessons,
    files,
    output,
    reportOutput,
    audioOutput,
    topics,
    drawnOn,
    passageAreas,
    areas,
    allFiles,
    courses,
  ] = await Promise.all([
    listStudyModules(businessId, id),
    listStudyLessonsForCourse(businessId, id),
    listStudyFiles(businessId, id),
    getStudyOutput(businessId, id, "overview"),
    getStudyOutput(businessId, id, "report"),
    getStudyOutput(businessId, id, "audio"),
    listStudyTopics(businessId),
    listTopicIdsFromCourse(businessId, id),
    listStudyPassageAreas(createServiceRoleClient(), businessId, id),
    listStudyAreas(businessId),
    listStudyFileSummaries(businessId),
    listStudyCourses(businessId),
  ])
  // While any of them is being written the page refreshes every 5 s, so nothing is compared until it is done. Only the
  // areas of the passages (above) are read every time: without them "Found in its files" would go away until then.
  const writing = [output, reportOutput, audioOutput].some((o) => o?.status === "queued" || o?.status === "generating")
  const made = writing ? null : output?.content
  const madeReport = writing ? null : reportOutput?.content
  const [sources, reportSources, audioSources, flags, reportFlags, audioFlags, passages] = await Promise.all([
    resolveStudySources(businessId, citedIds(output?.content ?? null)),
    resolveStudySources(businessId, citedIds(reportOutput?.content ?? null)),
    resolveStudySources(businessId, citedIds(audioOutput?.content ?? null)),
    getStudyLineFlags(businessId, output?.id),
    getStudyLineFlags(businessId, reportOutput?.id),
    getStudyLineFlags(businessId, audioOutput?.id),
    made || madeReport ? listStudyPassageIds(createServiceRoleClient(), businessId, id) : [],
  ])
  const now = groupPassages({ modules, lessons, files }, passages)
  const fileViews = files.map((f) => toStudyFileView(f))

  return (
    <div className="space-y-6">
      <GoToPlace />
      <CourseHeader
        course={course}
        fileCount={files.length}
        readableCount={files.filter(readFilesSends).length}
        areas={areas}
        foundIn={foundAreas(
          passageAreas.map((p) => p.body_areas),
          areas,
        )}
      />
      <CourseOverview
        courseId={course.id}
        courseTitle={course.title}
        overview={output && toOverviewView(output, sources, course.title)}
        changes={made ? overviewChanges(made.modules, now, modules, course.title) : []}
        report={reportOutput && toReportView(reportOutput, reportSources, course.title)}
        reportChanges={madeReport ? overviewChanges(madeReport.modules, now, modules, course.title) : []}
        audio={audioOutput && toAudioView(audioOutput, audioSources, reportOutput)}
        flags={{ overview: flags, report: reportFlags, audio: audioFlags }}
        fileCount={files.length}
        filesNeedHim={fileViews.some(fileNeedsHim)}
        files={
          <>
            <CourseStructure
              courseId={course.id}
              modules={modules.map(({ id, title }) => ({ id, title }))}
              lessons={lessons.map(({ id, module_id, title }) => ({ id, module_id, title }))}
              files={fileViews}
            />
            <div className="rounded-xl border border-border bg-white shadow-sm">
              <div className="border-b border-border px-6 py-4">
                <h3 className="flex items-center gap-2 text-base font-semibold text-primary">
                  <FolderUp className="size-5 text-muted-foreground" aria-hidden="true" />
                  Add files
                </h3>
                <p className="mt-1 max-w-xl text-sm text-muted-foreground">
                  Files go into this course. A folder&apos;s folders become modules.
                </p>
              </div>
              <StudyUploader
                courseId={course.id}
                saidAllowed={!!course.terms_ok_at}
                own={ownFiles(allFiles, courses)}
              />
            </div>
          </>
        }
      />
      <CourseTopics topics={topicsOfCourse(id, topics, drawnOn)} />
    </div>
  )
}
