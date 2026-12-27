import { requirePermission } from "@/lib/permissions/guard"
import { resolveAdminTenant } from "@/lib/tenancy/resolve"
import { listStudyAreas } from "@/lib/db/study-areas"
import { listStudyCourses } from "@/lib/db/study-courses"
import { listStudyFileSummaries } from "@/lib/db/study-files"
import { resolveStudySources } from "@/lib/db/study-outputs"
import { countOpenStudyGaps, listStudyQuestions } from "@/lib/db/study-questions"
import { AskPanel } from "@/components/admin/study/AskPanel"
import { StudySwitch } from "@/components/admin/study/StudySwitch"
import { toRecentQuestion } from "@/lib/study/question-view"

export const metadata = { title: "Ask | Study | Admin | DJP Athlete" }

export default async function AdminStudyAskPage() {
  await requirePermission("study")
  const { businessId } = await resolveAdminTenant()
  const [courses, files, questions, openGaps, areas] = await Promise.all([
    listStudyCourses(businessId),
    listStudyFileSummaries(businessId),
    listStudyQuestions(businessId),
    countOpenStudyGaps(businessId),
    listStudyAreas(businessId),
  ])
  const sources = await resolveStudySources(
    businessId,
    questions.flatMap((q) => q.answer.lines.flatMap((l) => l.cites)),
  )
  const read = new Set(files.filter((f) => f.status === "ready").map((f) => f.course_id))
  return (
    <div className="space-y-6">
      <StudySwitch open="Ask" openGaps={openGaps}>
        Ask a question the way you would say it. Every point of the answer shows where it came from.
      </StudySwitch>
      {/* The key: after a switch of business nothing of the first one may stay, also not an answer that is on its way. */}
      <AskPanel
        key={businessId}
        courses={courses.map(({ id, title }) => ({ id, title, read: read.has(id) }))}
        recent={questions.map((q) => toRecentQuestion(q, courses, sources, areas))}
        areas={areas}
      />
    </div>
  )
}
