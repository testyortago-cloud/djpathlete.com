// app/(admin)/admin/study/areas/[area]/page.tsx — everything about one body area, or "general". Reached from its card on
// the Study page.
import { notFound } from "next/navigation"
import { requirePermission } from "@/lib/permissions/guard"
import { resolveAdminTenant } from "@/lib/tenancy/resolve"
import { listStudyAreas } from "@/lib/db/study-areas"
import { listStudyPassageAreas } from "@/lib/db/study-chunks"
import { listStudyCourses } from "@/lib/db/study-courses"
import { listStudyFileSummaries } from "@/lib/db/study-files"
import { listStudyModuleSummaries } from "@/lib/db/study-modules"
import { listStudyTopicPages } from "@/lib/db/study-outputs"
import { listStudyGaps } from "@/lib/db/study-questions"
import { listStudyTopics } from "@/lib/db/study-topics"
import { AreaPage } from "@/components/admin/study/AreaPage"
import { STUDY_BODY_AREAS, isOwnArea, type BodyArea } from "@/lib/study/body-areas"
import { toAreas } from "@/lib/study/areas"
import { GENERAL, topicAreas, toTopicViews } from "@/lib/study/topic-view"
import { createServiceRoleClient } from "@/lib/supabase"

type Props = { params: Promise<{ area: string }> }

/** The one the address names. General has a null `area`; undefined for a word that is no area. */
const areaOf = (word: string, areas: readonly BodyArea[]) => topicAreas(areas).find((a) => (a.area ?? GENERAL) === word)

/** An own area is only "Body area" here: like a course's or a topic's, its name stays out of the title. */
export async function generateMetadata({ params }: Props) {
  const { area } = await params
  const name = isOwnArea(area) ? "Body area" : areaOf(area, STUDY_BODY_AREAS)?.label
  return { title: `${name ? `${name} | ` : ""}Study | Admin | DJP Athlete` }
}

export default async function AdminStudyAreaPage({ params }: Props) {
  await requirePermission("study")
  const { businessId } = await resolveAdminTenant()
  const areas = await listStudyAreas(businessId)
  const own = areaOf((await params).area, areas)
  if (!own) notFound()
  const [courses, modules, files, passages, topics, pages, gaps] = await Promise.all([
    listStudyCourses(businessId),
    listStudyModuleSummaries(businessId),
    listStudyFileSummaries(businessId),
    listStudyPassageAreas(createServiceRoleClient(), businessId),
    listStudyTopics(businessId),
    listStudyTopicPages(businessId),
    listStudyGaps(businessId),
  ])
  const views = toTopicViews(topics, courses, pages, { passages, files }, areas)
  const all = toAreas({ areas, courses, modules, files, passages, topics: views, gaps })
  return <AreaPage own={all.find((a) => a.area === own.area)!} anyModules={modules.length > 0} />
}
