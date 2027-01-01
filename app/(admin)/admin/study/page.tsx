import Link from "next/link"
import { Folder, FolderInput, Library, Plus } from "lucide-react"
import { requirePermission } from "@/lib/permissions/guard"
import { resolveAdminTenant } from "@/lib/tenancy/resolve"
import { listStudyAreas } from "@/lib/db/study-areas"
import { listStudyCourses, type StudyCourse } from "@/lib/db/study-courses"
import { listStudyFileSummaries, type StudyFileSummary } from "@/lib/db/study-files"
import { listStudyPassageAreas } from "@/lib/db/study-chunks"
import { listStudyFolders } from "@/lib/db/study-folders"
import { listStudyModuleSummaries } from "@/lib/db/study-modules"
import { listStudyGaps } from "@/lib/db/study-questions"
import { listStudyTopics } from "@/lib/db/study-topics"
import { toAreas } from "@/lib/study/areas"
import { courseStatus } from "@/lib/study/course-status"
import { ownFiles } from "@/lib/study/own-files"
import { GENERAL, toTopicViews } from "@/lib/study/topic-view"
import { createServiceRoleClient } from "@/lib/supabase"
import { AreaCards } from "@/components/admin/study/AreaCards"
import { LINK, UNDER } from "@/components/admin/study/AreaPage"
import { GoToPlace } from "@/components/admin/study/GoToPlace"
import { HomeSearch } from "@/components/admin/study/SearchBox"
import { StudySwitch } from "@/components/admin/study/StudySwitch"
import { StudyUploader } from "@/components/admin/study/StudyUploader"
import { Button } from "@/components/ui/button"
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

/** On a phone what is in these is under the name. */
const COLUMN = "hidden md:table-cell"

export const metadata = { title: "Study | Admin | DJP Athlete" }

const day = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", year: "numeric" })

export default async function AdminStudyPage() {
  await requirePermission("study")
  const { businessId } = await resolveAdminTenant()
  const [courses, summaries, modules, passages, topics, gaps, bodyAreas, folders] = await Promise.all([
    listStudyCourses(businessId),
    listStudyFileSummaries(businessId),
    listStudyModuleSummaries(businessId),
    listStudyPassageAreas(createServiceRoleClient(), businessId),
    listStudyTopics(businessId),
    listStudyGaps(businessId),
    listStudyAreas(businessId),
    listStudyFolders(businessId),
  ])
  // Without the topics' pages: a card only counts topics.
  const areas = toAreas({
    areas: bodyAreas,
    courses,
    modules,
    files: summaries,
    passages,
    topics: toTopicViews(topics, courses, [], null, bodyAreas),
    gaps,
  })
  const anything = areas.some((a) => a.courses.length + a.topics.length + a.gaps.length > 0)

  const filesByCourse = new Map<string, Pick<StudyFileSummary, "status" | "kind" | "created_at">[]>()
  for (const s of summaries) {
    const list = filesByCourse.get(s.course_id) ?? []
    list.push(s)
    filesByCourse.set(s.course_id, list)
  }

  const courseRow = (c: StudyCourse) => {
    const files = filesByCourse.get(c.id) ?? []
    const { tone, label } = courseStatus(files)
    const status = <DataTableBadge tone={tone}>{label}</DataTableBadge>
    const updated = day.format(new Date(c.updated_at))
    const about = areas.filter((a) => a.courses.some(({ id }) => id === c.id))
    const badges = about.map(({ area, label }) => (
      <DataTableBadge key={area ?? GENERAL} className="whitespace-nowrap">
        {label}
      </DataTableBadge>
    ))
    return (
      <DataTableRow key={c.id}>
        <DataTableCell className="max-md:wrap-anywhere">
          <Link href={`/admin/study/courses/${c.id}`} className={`${LINK} font-medium text-primary hover:underline`}>
            {c.title}
          </Link>
          {c.source && <p className="text-xs text-muted-foreground">{c.source}</p>}
          <div className="mt-1 flex flex-wrap gap-1 md:hidden">{badges}</div>
          <div className={`${UNDER} mt-2`}>
            {files.length} {files.length === 1 ? "file" : "files"}
            {status}
            {updated}
          </div>
        </DataTableCell>
        <DataTableCell className={COLUMN}>
          <div className="flex flex-wrap gap-1">{badges}</div>
        </DataTableCell>
        <DataTableCell align="right" className={COLUMN}>
          {files.length}
        </DataTableCell>
        <DataTableCell className={COLUMN}>{status}</DataTableCell>
        <DataTableCell muted className={COLUMN}>
          {updated}
        </DataTableCell>
      </DataTableRow>
    )
  }
  const loose = courses.filter((c) => !c.folder_id)
  // Without a course there is nothing to look for in them.
  const shown = courses.length > 0 ? folders : []

  return (
    <div className="space-y-6">
      <GoToPlace />
      <StudySwitch
        open="Courses"
        openGaps={gaps.filter((g) => g.gap_status === "open").length}
        action={
          // A plain anchor, not a Link: a Next link to a place on the page lands at the top (audit H1: the box is
          // last on the page, two screens down on a phone).
          // h-11 md:h-9 is WriteUpPanel's TAP, written out: a constant from a client file is no string here.
          <Button asChild className="h-11 md:h-9">
            <a href="#add-a-course">
              <Plus /> Add a course
            </a>
          </Button>
        }
      >
        Your courses in one place, summed up and easy to find.
      </StudySwitch>

      {summaries.some((f) => f.status === "ready") && <HomeSearch />}

      {anything && (
        <>
          <AreaCards areas={areas} />
          <div className="mb-3 flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
            <h2 className="text-base font-semibold text-primary">All courses</h2>
            {(courses.length > 1 || shown.length > 0) && (
              <Button asChild variant="outline" className="h-11 md:h-9">
                <Link href="/admin/study/organize">
                  <FolderInput /> Organize in folders
                </Link>
              </Button>
            )}
          </div>
        </>
      )}
      <DataTableCard>
        <DataTable>
          <DataTableHeader>
            <DataTableHead>Course</DataTableHead>
            <DataTableHead className={COLUMN}>Body areas</DataTableHead>
            <DataTableHead align="right" className={COLUMN}>
              Files
            </DataTableHead>
            <DataTableHead className={COLUMN}>Status</DataTableHead>
            <DataTableHead className={COLUMN}>Updated</DataTableHead>
          </DataTableHeader>
          {shown.map((f) => {
            const own = courses.filter((c) => c.folder_id === f.id)
            return (
              <tbody key={f.id} className="border-b border-border">
                <FolderRow title={f.title} folder />
                {own.map(courseRow)}
                {own.length === 0 && <DataTableEmpty colSpan={5}>No courses in this folder yet.</DataTableEmpty>}
              </tbody>
            )
          })}
          <tbody>
            {shown.length > 0 && loose.length > 0 && <FolderRow title="Not in a folder" />}
            {loose.map(courseRow)}
            {courses.length === 0 && (
              <DataTableEmpty colSpan={5}>
                No courses yet. Add your first course below. Study reads its files once they are uploaded.
              </DataTableEmpty>
            )}
          </tbody>
        </DataTable>
      </DataTableCard>

      <div id="add-a-course" className="scroll-mt-20 rounded-xl border border-border bg-white shadow-sm">
        <div className="border-b border-border px-6 py-4">
          <h2 className="flex items-center gap-2 text-base font-semibold text-primary">
            <Library className="size-5 text-muted-foreground" aria-hidden="true" />
            Add a course
          </h2>
          <p className="mt-1 max-w-xl text-sm text-muted-foreground">
            Upload a course&apos;s PDFs, documents, pictures and videos. A folder becomes a course, and each folder
            inside it becomes a module. Study starts reading each file once it is uploaded. A Loom waits for its
            transcript.
          </p>
        </div>
        <StudyUploader
          courses={courses.map(({ id, title, terms_ok_at }) => ({ id, title, allowed: !!terms_ok_at }))}
          own={ownFiles(summaries, courses)}
        />
      </div>
    </div>
  )
}

/** The line above the courses of one folder. */
function FolderRow({ title, folder }: { title: string; folder?: boolean }) {
  return (
    <tr className="border-b border-border bg-surface">
      <th scope="rowgroup" colSpan={5} className="px-4 py-2 text-left font-semibold text-primary wrap-anywhere">
        {folder && <Folder className="mr-2 inline size-4 align-text-bottom text-muted-foreground" aria-hidden="true" />}
        {title}
      </th>
    </tr>
  )
}
