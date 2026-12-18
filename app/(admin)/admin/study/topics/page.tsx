import { requirePermission } from "@/lib/permissions/guard"
import { resolveAdminTenant } from "@/lib/tenancy/resolve"
import { listStudyPassageAreas } from "@/lib/db/study-chunks"
import { listStudyCourses } from "@/lib/db/study-courses"
import { listStudyFileSummaries } from "@/lib/db/study-files"
import { listStudyTopicPages } from "@/lib/db/study-outputs"
import { listStudyTopics } from "@/lib/db/study-topics"
import { StudySwitch } from "@/components/admin/study/StudySwitch"
import { TopicsPanel } from "@/components/admin/study/TopicsPanel"
import { toTopicViews } from "@/lib/study/topic-view"
import { createServiceRoleClient } from "@/lib/supabase"

export const metadata = { title: "Topics | Study | Admin | DJP Athlete" }

export default async function AdminStudyTopicsPage() {
  await requirePermission("study")
  const { businessId } = await resolveAdminTenant()
  const [topics, courses, pages, passages, files] = await Promise.all([
    listStudyTopics(businessId),
    listStudyCourses(businessId),
    listStudyTopicPages(businessId),
    listStudyPassageAreas(createServiceRoleClient(), businessId),
    listStudyFileSummaries(businessId),
  ])
  return (
    <div className="space-y-6">
      <StudySwitch open="Topics">
        The subjects your courses cover. Keep the ones you want, remove the rest, or add your own.
      </StudySwitch>
      <TopicsPanel topics={toTopicViews(topics, courses, pages, { passages, files })} anyRead={passages.length > 0} />
    </div>
  )
}
