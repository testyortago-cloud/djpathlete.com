// app/(admin)/admin/study/areas/[area]/page.tsx — everything about one body area, or "general". Reached from its card on
// the Study page.
import { notFound } from "next/navigation"
import { requirePermission } from "@/lib/permissions/guard"
import { resolveAdminTenant } from "@/lib/tenancy/resolve"
import { listStudyPassageAreas } from "@/lib/db/study-chunks"
import { listStudyCourses } from "@/lib/db/study-courses"
import { listStudyFileSummaries } from "@/lib/db/study-files"
import { listStudyModuleSummaries } from "@/lib/db/study-modules"
import { listStudyTopicPages } from "@/lib/db/study-outputs"
import { listStudyGaps } from "@/lib/db/study-questions"
import { listStudyTopics } from "@/lib/db/study-topics"
import { AreaPage } from "@/components/admin/study/AreaPage"
import { toAreas } from "@/lib/study/areas"
import { GENERAL, TOPIC_AREAS, topicAreaLabel, toTopicViews } from "@/lib/study/topic-view"
import { createServiceRoleClient } from "@/lib/supabase"

type Props = { params: Promise<{ area: string }> }

/** Null for General, undefined for a word that is no area. */
const areaOf = (word: string) => TOPIC_AREAS.find((a) => (a ?? GENERAL) === word)

export async function generateMetadata({ params }: Props) {
  const area = areaOf((await params).area)
  return { title: `${area === undefined ? "" : `${topicAreaLabel(area)} | `}Study | Admin | DJP Athlete` }
}

export default async function AdminStudyAreaPage({ params }: Props) {
  await requirePermission("study")
  const area = areaOf((await params).area)
  if (area === undefined) notFound()
  const { businessId } = await resolveAdminTenant()
  const [courses, modules, files, passages, topics, pages, gaps] = await Promise.all([
    listStudyCourses(businessId),
    listStudyModuleSummaries(businessId),
    listStudyFileSummaries(businessId),
    listStudyPassageAreas(createServiceRoleClient(), businessId),
    listStudyTopics(businessId),
    listStudyTopicPages(businessId),
    listStudyGaps(businessId),
  ])
  const views = toTopicViews(topics, courses, pages, { passages, files })
  const areas = toAreas({ courses, modules, files, passages, topics: views, gaps })
  return <AreaPage own={areas.find((a) => a.area === area)!} anyModules={modules.length > 0} />
}
