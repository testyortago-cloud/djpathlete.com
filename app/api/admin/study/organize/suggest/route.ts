// app/api/admin/study/organize/suggest/route.ts — how his courses, the files of a course, or the files he is about to
// upload could be grouped. Changes nothing: the page shows it, and he saves it or not. There is no price box, as on Ask:
// 300 files cost about $0.003, and the page says it costs less than a cent.
import { NextResponse } from "next/server"
import { withAudit } from "@/lib/audit/with-audit"
import type { AuditAction } from "@/lib/audit/actions"
import { listStudyAreas } from "@/lib/db/study-areas"
import { listStudyFirstPassages, listStudyPassageAreas } from "@/lib/db/study-chunks"
import { listStudyCourses } from "@/lib/db/study-courses"
import { listStudyFiles, listStudyFileSummaries } from "@/lib/db/study-files"
import { listStudyTopics } from "@/lib/db/study-topics"
import { rateLimit } from "@/lib/shop/rate-limit"
import { foundAreas } from "@/lib/study/areas"
import { costOfError } from "@/lib/study/ask-model"
import { bodyAreaLabel } from "@/lib/study/body-areas"
import { isPaymentRequired } from "@/lib/study/failure-reason"
import { SORT_LIMIT_MS, suggestGroups, type ToSort } from "@/lib/study/organize"
import { notFound, parseBody, studyGate } from "@/lib/study/route-guard"
import { createServiceRoleClient } from "@/lib/supabase"
import { studyOrganizeSuggestSchema } from "@/lib/validators/study"

/** SORT_LIMIT_MS, and 30 s to read what there is; a test holds them together. */
export const maxDuration = 120

const ARRANGEMENT_SUGGESTED: AuditAction = "study.arrangement_suggested"
const MOST = 20
const WINDOW_MS = 10 * 60_000
const TOO_MANY = "That is a lot of suggestions at once. Wait 10 minutes, then try again."
const EMPTY = "The AI balance is empty. Top it up, then try again. You can still sort them yourself."
const FAILED = "Study could not suggest anything just now. Try again, or sort them yourself."

const MOST_TOPICS = 6
const MOST_WORDS = 40

/** Each course with its body areas and topics. Null when one of them is not there. */
async function describeCourses(businessId: string, ids: string[]): Promise<ToSort[] | null> {
  const [courses, files, passages, topics, areas] = await Promise.all([
    listStudyCourses(businessId),
    listStudyFileSummaries(businessId),
    listStudyPassageAreas(createServiceRoleClient(), businessId),
    listStudyTopics(businessId),
    listStudyAreas(businessId),
  ])
  const courseOf = new Map(files.map((f) => [f.id, f.course_id]))
  const out = ids.map((id) => {
    const course = courses.find((c) => c.id === id)
    if (!course) return null
    const tags = passages.filter((p) => courseOf.get(p.file_id) === id).map((p) => p.body_areas)
    const about = [
      ...new Set([...course.body_areas, ...foundAreas(tags, areas)].map((code) => bodyAreaLabel(code, areas))),
      ...topics
        .filter((t) => t.status !== "dismissed" && t.course_ids.includes(id))
        .slice(0, MOST_TOPICS)
        .map((t) => t.title),
    ]
    return { name: course.title, about: about.join(", ") }
  })
  return out.every((c) => c !== null) ? out : null
}

/** Each file with its first words. A file that is not read yet has only its name. Null when one is not there. */
async function describeFiles(businessId: string, courseId: string, ids: string[]): Promise<ToSort[] | null> {
  const [files, passages] = await Promise.all([
    listStudyFiles(businessId, courseId),
    listStudyFirstPassages(createServiceRoleClient(), businessId, courseId),
  ])
  const first = new Map(passages.map((p) => [p.file_id, p.text]))
  const out = ids.map((id) => {
    const file = files.find((f) => f.id === id)
    const words = first.get(id)?.split(/\s+/).filter(Boolean).slice(0, MOST_WORDS).join(" ")
    return file ? { name: file.original_name, about: words } : null
  })
  return out.every((f) => f !== null) ? out : null
}

/** What was spent goes on the audit row whatever the answer is, so it travels on a header withAudit takes off. */
const SPENT = "x-audit-arrangement"

export const POST = withAudit(
  {
    action: ARRANGEMENT_SUGGESTED,
    category: "admin_write",
    metadata: (_request, response) => JSON.parse(response.headers.get(SPENT) ?? "{}"),
  },
  async (request) => {
    const gate = await studyGate(request)
    if (gate instanceof Response) return gate
    const { businessId, userId } = gate
    const body = await parseBody(request, studyOrganizeSuggestSchema)
    if (body instanceof Response) return body
    const { data } = body
    // ponytail: counts in the memory of one server instance, like Ask.
    if (!rateLimit(`study-organize:${userId}`, MOST, WINDOW_MS).ok) {
      return NextResponse.json({ error: TOO_MANY }, { status: 429 })
    }
    const items =
      data.kind === "courses"
        ? await describeCourses(businessId, data.items)
        : data.kind === "files"
          ? await describeFiles(businessId, data.course_id, data.items)
          : data.items.map((name) => ({ name }))
    if (!items) return notFound()

    const answer = (response: NextResponse, cost_usd: number, groups = 0) => {
      response.headers.set(SPENT, JSON.stringify({ kind: data.kind, items: items.length, groups, cost_usd }))
      return response
    }
    try {
      const signal = AbortSignal.timeout(SORT_LIMIT_MS)
      const { groups, costUsd } = await suggestGroups(data.kind, items, data.groups, signal)
      return answer(NextResponse.json({ groups }), costUsd, groups.length)
    } catch (err) {
      // Not the message: a provider's can repeat what was sent to it.
      const { status, name } = err as { status?: number; name?: string }
      console.error(`[study] suggesting an arrangement failed: ${status ?? name}`)
      const error = isPaymentRequired(err) ? EMPTY : FAILED
      return answer(NextResponse.json({ error }, { status: 502 }), costOfError(err))
    }
  },
)
