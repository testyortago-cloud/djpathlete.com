import { notFound } from "next/navigation"
import { z } from "zod"
import { requirePermission } from "@/lib/permissions/guard"
import { resolveAdminTenant } from "@/lib/tenancy/resolve"
import { listStudyAreas } from "@/lib/db/study-areas"
import { listStudyPassageAreas } from "@/lib/db/study-chunks"
import { listStudyCourses } from "@/lib/db/study-courses"
import { listStudyFileSummaries } from "@/lib/db/study-files"
import { getStudyLineFlags } from "@/lib/db/study-line-flags"
import { getStudyTopicOutput, resolveStudySources } from "@/lib/db/study-outputs"
import { hasStudyTopicGap } from "@/lib/db/study-questions"
import { getStudyTopic } from "@/lib/db/study-topics"
import { getUserById } from "@/lib/db/users"
import { TopicPage } from "@/components/admin/study/TopicPage"
import { citedIds } from "@/lib/study/overview-view"
import { isTopicOutOfDate, toTopicPageView } from "@/lib/study/topic-page"
import { topicAreaLabel } from "@/lib/study/topic-view"
import { createServiceRoleClient } from "@/lib/supabase"

export const metadata = { title: "Topic | Study | Admin | DJP Athlete" }

export default async function AdminStudyTopicPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await requirePermission("study")
  const { id } = await params
  // A malformed id would reach Postgres as a uuid cast error (a 500); it names no topic, so it is a 404.
  if (!z.guid().safeParse(id).success) notFound()
  const { businessId } = await resolveAdminTenant()
  const topic = await getStudyTopic(businessId, id)
  if (!topic || topic.status === "dismissed") notFound()
  const [output, courses, areas] = await Promise.all([
    getStudyTopicOutput(businessId, id),
    listStudyCourses(businessId),
    listStudyAreas(businessId),
  ])
  const content = output?.content ?? null
  // While it is being written the page refreshes every 5 s, so nothing is compared until it is done.
  const compared = output?.status === "ready" || output?.status === "failed" ? content : null
  const checker = output?.checked_by ?? null
  const [sources, checkedBy, flags, referGap, passages, files] = await Promise.all([
    resolveStudySources(businessId, citedIds(content)),
    !checker
      ? null
      : checker === session.user.id
        ? "you"
        : getUserById(checker).then((u) => `${u.first_name} ${u.last_name}`.trim()),
    getStudyLineFlags(businessId, output?.id),
    hasStudyTopicGap(businessId, id),
    compared ? listStudyPassageAreas(createServiceRoleClient(), businessId) : [],
    compared ? listStudyFileSummaries(businessId) : [],
  ])
  return (
    <TopicPage
      topic={{ id, title: topic.title, area: topicAreaLabel(topic.body_area, areas), kept: topic.status === "kept" }}
      view={output && toTopicPageView(output, courses, sources, checkedBy)}
      flags={flags}
      referGap={referGap}
      outOfDate={compared !== null && isTopicOutOfDate(topic.body_area, compared, { passages, files })}
    />
  )
}
