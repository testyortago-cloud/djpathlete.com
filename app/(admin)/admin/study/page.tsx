import Link from "next/link"
import { Library } from "lucide-react"
import { requirePermission } from "@/lib/permissions/guard"
import { resolveAdminTenant } from "@/lib/tenancy/resolve"
import { listStudyCourses } from "@/lib/db/study-courses"
import { listStudyFileSummaries, type StudyFileStatus } from "@/lib/db/study-files"
import { countOpenStudyGaps } from "@/lib/db/study-questions"
import { bodyAreaLabel } from "@/lib/study/body-areas"
import { courseStatus } from "@/lib/study/course-status"
import { StudySwitch } from "@/components/admin/study/StudySwitch"
import { StudyUploader } from "@/components/admin/study/StudyUploader"
import {
  DataTable,
  DataTableBadge,
  DataTableCard,
  DataTableCell,
  DataTableEmpty,
  DataTableHead,
  DataTableHeader,
  DataTableRow,
} from "@/components/ui/data-table"

export const metadata = { title: "Study | Admin | DJP Athlete" }

const day = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" })

export default async function AdminStudyPage() {
  await requirePermission("study")
  const { businessId } = await resolveAdminTenant()
  const [courses, summaries, openGaps] = await Promise.all([
    listStudyCourses(businessId),
    listStudyFileSummaries(businessId),
    countOpenStudyGaps(businessId),
  ])

  const filesByCourse = new Map<string, { status: StudyFileStatus }[]>()
  for (const s of summaries) {
    const list = filesByCourse.get(s.course_id) ?? []
    list.push(s)
    filesByCourse.set(s.course_id, list)
  }

  return (
    <div className="space-y-6">
      <StudySwitch open="Courses" openGaps={openGaps}>
        Your courses in one place, summed up and easy to find.
      </StudySwitch>

      <DataTableCard>
        <DataTable>
          <DataTableHeader>
            <DataTableHead>Course</DataTableHead>
            <DataTableHead>Body areas</DataTableHead>
            <DataTableHead align="right">Files</DataTableHead>
            <DataTableHead>Status</DataTableHead>
            <DataTableHead>Updated</DataTableHead>
          </DataTableHeader>
          <tbody>
            {courses.map((c) => {
              const files = filesByCourse.get(c.id) ?? []
              const status = courseStatus(files)
              return (
                <DataTableRow key={c.id}>
                  <DataTableCell>
                    <Link href={`/admin/study/courses/${c.id}`} className="font-medium text-primary hover:underline">
                      {c.title}
                    </Link>
                    {c.source && <p className="text-xs text-muted-foreground">{c.source}</p>}
                  </DataTableCell>
                  <DataTableCell>
                    <div className="flex flex-wrap gap-1">
                      {c.body_areas.length ? (
                        c.body_areas.map((a) => <DataTableBadge key={a}>{bodyAreaLabel(a)}</DataTableBadge>)
                      ) : (
                        <DataTableBadge>General</DataTableBadge>
                      )}
                    </div>
                  </DataTableCell>
                  <DataTableCell align="right">{files.length}</DataTableCell>
                  <DataTableCell>
                    <DataTableBadge tone={status.tone}>{status.label}</DataTableBadge>
                  </DataTableCell>
                  <DataTableCell muted>{day.format(new Date(c.updated_at))}</DataTableCell>
                </DataTableRow>
              )
            })}
            {courses.length === 0 && (
              <DataTableEmpty colSpan={5}>No courses yet. Add your first course below.</DataTableEmpty>
            )}
          </tbody>
        </DataTable>
      </DataTableCard>

      <div className="rounded-xl border border-border bg-white shadow-sm">
        <div className="border-b border-border px-6 py-4">
          <h2 className="flex items-center gap-2 text-base font-semibold text-primary">
            <Library className="size-5 text-muted-foreground" aria-hidden="true" />
            Add a course
          </h2>
          <p className="mt-1 max-w-xl text-sm text-muted-foreground">
            Upload a course&apos;s PDFs, documents, pictures and videos. A folder becomes a course, and each folder
            inside it becomes a module.
          </p>
        </div>
        <StudyUploader />
      </div>
    </div>
  )
}
