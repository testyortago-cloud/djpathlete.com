import { requirePermission } from "@/lib/permissions/guard"
import { resolveAdminTenant } from "@/lib/tenancy/resolve"
import { listStudyAreas } from "@/lib/db/study-areas"
import { listStudyPassageAreas } from "@/lib/db/study-chunks"
import { listStudyCourses } from "@/lib/db/study-courses"
import { listStudyFileSummaries } from "@/lib/db/study-files"
import { listStudyTopicPages } from "@/lib/db/study-outputs"
import { countOpenStudyGaps } from "@/lib/db/study-questions"
import { listStudyTopics } from "@/lib/db/study-topics"
import { StudySwitch } from "@/components/admin/study/StudySwitch"
import { TopicsPanel } from "@/components/admin/study/TopicsPanel"
import { toTopicViews } from "@/lib/study/topic-view"
import { createServiceRoleClient } from "@/lib/supabase"

export const metadata = { title: "Topics | Study | Admin | DJP Athlete" }

export default async function AdminStudyTopicsPage() {
  await requirePermission("study")
  const { businessId } = await resolveAdminTenant()
  const [topics, courses, pages, openGaps, areas] = await Promise.all([
    listStudyTopics(businessId),
    listStudyCourses(businessId),
    listStudyTopicPages(businessId),
    countOpenStudyGaps(businessId),
    listStudyAreas(businessId),
  ])
  let views = toTopicViews(topics, courses, pages, null, areas)
  // While one is being written this refreshes every 5 s, so nothing is compared until it is done. Something has been read
  // then, or it could not have been started.
  let anyRead = true
  if (!views.some((t) => t.page === "writing")) {
    const [passages, files] = await Promise.all([
      listStudyPassageAreas(createServiceRoleClient(), businessId),
      listStudyFileSummaries(businessId),
    ])
    views = toTopicViews(topics, courses, pages, { passages, files }, areas)
    anyRead = passages.length > 0
  }
  return (
    <div className="space-y-6">
      <StudySwitch open="Topics" openGaps={openGaps}>
        The subjects your courses cover. Keep the ones you want, remove the rest, or add your own.
      </StudySwitch>
      {/* By business: what he removed in one is not shown in another. */}
      <TopicsPanel key={businessId} topics={views} areas={areas} anyRead={anyRead} />
    </div>
  )
}
