// app/api/admin/study/topics/suggest/route.ts — suggests topics from every course that has been read. GET says what it
// would cost and spends nothing; POST does it, and only with `confirm: true` and the cost the dialog showed.
import { NextResponse } from "next/server"
import { withAudit } from "@/lib/audit/with-audit"
import type { AuditAction } from "@/lib/audit/actions"
import { listStudyAreas } from "@/lib/db/study-areas"
import { listStudyTopicPassages } from "@/lib/db/study-chunks"
import { listStudyFileSummaries } from "@/lib/db/study-files"
import { listStudyTopics, saveSuggestedTopics } from "@/lib/db/study-topics"
import { COST_CHANGED, costsMore } from "@/lib/study/estimate"
import { AI_BALANCE_EMPTY } from "@/lib/study/failure-reason"
import { parseBody, studyGate } from "@/lib/study/route-guard"
import { estimateTopics, groupForTopics, suggestTopics } from "@/lib/study/suggest-topics"
import { topicAreaLabel } from "@/lib/study/topic-view"
import { createServiceRoleClient } from "@/lib/supabase"
import { studySuggestTopicsSchema } from "@/lib/validators/study"

/** The model calls take LONGEST_RUN_MS (lib/study/suggest-topics.ts) at most; a test keeps the two in step. */
export const maxDuration = 300

const TOPICS_SUGGESTED: AuditAction = "study.topics_suggested"
const NOTHING_READ = "None of your files have been read yet. Read a course's files first."
const NOTHING_FOUND = "Your courses could not be read for topics. Press Try again."
const NOT_FINISHED = "The topics could not be finished."
const TRY_AGAIN = "Press Try again."
const NOT_SAVED = "The topics could not be saved. Press Try again."

async function load(businessId: string) {
  const [files, passages, existing, areas] = await Promise.all([
    listStudyFileSummaries(businessId),
    listStudyTopicPassages(createServiceRoleClient(), businessId),
    listStudyTopics(businessId),
    listStudyAreas(businessId),
  ])
  // Only the passages of files that are read, as for a topic's page (loadTopicPlan): a file being read again, or that
  // failed, can still have passages from before.
  const ready = new Set(files.filter((f) => f.status === "ready").map((f) => f.id))
  const groups = groupForTopics(
    passages.filter((p) => ready.has(p.file_id)),
    areas,
  )
  return { groups, existing, areas, estimate: estimateTopics(groups, existing) }
}
const nothingRead = () => NextResponse.json({ error: NOTHING_READ }, { status: 409 })

export async function GET(request: Request) {
  const gate = await studyGate(request)
  if (gate instanceof Response) return gate
  const { groups, estimate } = await load(gate.businessId)
  return groups.length ? NextResponse.json({ estimate }) : nothingRead()
}

/** What was spent goes on the audit row whatever the answer is, so it travels on a header withAudit takes off. */
const SPENT = "x-audit-topics"

export const POST = withAudit(
  {
    action: TOPICS_SUGGESTED,
    category: "admin_write",
    metadata: (_request, response) => JSON.parse(response.headers.get(SPENT) ?? "{}"),
  },
  async (request) => {
    const gate = await studyGate(request)
    if (gate instanceof Response) return gate
    const body = await parseBody(request, studySuggestTopicsSchema)
    if (body instanceof Response) return body
    const { groups, existing, areas, estimate } = await load(gate.businessId)
    if (!groups.length) return nothingRead()
    if (costsMore(estimate, body.data.shownUsd)) {
      return NextResponse.json({ error: COST_CHANGED, estimate }, { status: 409 })
    }

    const { topics, failedAreas, balanceEmpty, costUsd } = await suggestTopics(groups, existing, areas)
    const answer = (status: number, json: object, { saved, failed } = { saved: 0, failed: 0 }) => {
      const spent = { cost_usd: costUsd, added: saved, not_saved: failed }
      const counts = { areas: groups.length, areas_failed: failedAreas.length }
      return NextResponse.json(json, { status, headers: { [SPENT]: JSON.stringify({ ...spent, ...counts }) } })
    }
    const whatToDo = balanceEmpty ? AI_BALANCE_EMPTY : TRY_AGAIN
    if (failedAreas.length === groups.length) {
      return answer(502, { error: balanceEmpty ? AI_BALANCE_EMPTY : NOTHING_FOUND })
    }
    if (!topics) return answer(502, { error: `${NOT_FINISHED} ${whatToDo}` })

    const count = await saveSuggestedTopics(gate.businessId, topics, gate.userId)
    if (count.failed && !count.saved) return answer(500, { error: NOT_SAVED }, count)
    const problems = [
      failedAreas.length &&
        `Some areas could not be read: ${failedAreas.map((a) => topicAreaLabel(a, areas)).join("; ")}.`,
      count.failed && `${count.failed} ${count.failed === 1 ? "topic" : "topics"} could not be saved.`,
    ].filter(Boolean)
    const problem = problems.length ? [...problems, whatToDo].join(" ") : null
    return answer(200, { added: count.saved, problem }, count)
  },
)
