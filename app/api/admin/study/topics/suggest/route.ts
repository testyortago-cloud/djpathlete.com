// app/api/admin/study/topics/suggest/route.ts — suggests topics from every course that has been read. GET says what it
// would cost and spends nothing; POST does it, and only with `confirm: true` and the cost the dialog showed.
import { NextResponse } from "next/server"
import { withAudit } from "@/lib/audit/with-audit"
import type { AuditAction } from "@/lib/audit/actions"
import { listStudyTopicPassages } from "@/lib/db/study-chunks"
import { listStudyTopics, saveSuggestedTopics } from "@/lib/db/study-topics"
import { AI_BALANCE_EMPTY } from "@/lib/study/failure-reason"
import { parseBody, studyGate } from "@/lib/study/route-guard"
import { estimateTopics, groupForTopics, suggestTopics } from "@/lib/study/suggest-topics"
import { topicAreaLabel } from "@/lib/study/topic-view"
import { createServiceRoleClient } from "@/lib/supabase"
import { studySuggestTopicsSchema } from "@/lib/validators/study"

/** Up to nine model calls, three at once (CALL_MS in lib/study/suggest-topics.ts). */
export const maxDuration = 300

const TOPICS_SUGGESTED: AuditAction = "study.topics_suggested"
const NOTHING_READ = "None of your files have been read yet. Read a course's files first."
const COST_CHANGED = "The cost has changed. Please check it again."
const NOTHING_FOUND = "Your courses could not be read for topics. Press Try again."
const NOT_SAVED = "The topics could not be saved. Press Try again."

async function load(businessId: string) {
  const [passages, topics] = await Promise.all([
    listStudyTopicPassages(createServiceRoleClient(), businessId),
    listStudyTopics(businessId),
  ])
  const groups = groupForTopics(passages)
  const existing = topics.map((t) => t.title)
  return { groups, existing, estimate: estimateTopics(groups, existing) }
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
    const { groups, existing, estimate } = await load(gate.businessId)
    if (!groups.length) return nothingRead()
    // A cent dearer or more. The tiny step keeps floating point from hiding an exact cent.
    if (estimate.usd - body.data.shownUsd >= 0.01 - 1e-9) {
      return NextResponse.json({ error: COST_CHANGED, estimate }, { status: 409 })
    }

    const { topics, failedAreas, balanceEmpty, costUsd } = await suggestTopics(groups, existing)
    const answer = (status: number, json: object, added: number) =>
      NextResponse.json(json, {
        status,
        headers: {
          [SPENT]: JSON.stringify({ cost_usd: costUsd, added, areas: groups.length, areas_failed: failedAreas.length }),
        },
      })
    if (failedAreas.length === groups.length) {
      return answer(502, { error: balanceEmpty ? AI_BALANCE_EMPTY : NOTHING_FOUND }, 0)
    }
    try {
      const added = await saveSuggestedTopics(gate.businessId, topics, gate.userId)
      const problem = failedAreas.length
        ? `Some areas could not be read: ${failedAreas.map(topicAreaLabel).join("; ")}. ${balanceEmpty ? AI_BALANCE_EMPTY : "Press Try again."}`
        : null
      return answer(200, { added, problem }, added)
    } catch (err) {
      console.error("[study] could not save suggested topics", err)
      return answer(500, { error: NOT_SAVED }, 0)
    }
  },
)
