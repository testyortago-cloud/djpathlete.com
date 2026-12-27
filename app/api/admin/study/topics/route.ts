// app/api/admin/study/topics/route.ts — adds a topic the coach typed.
import { NextResponse } from "next/server"
import { withAudit } from "@/lib/audit/with-audit"
import type { AuditAction } from "@/lib/audit/actions"
import { addStudyTopic } from "@/lib/db/study-topics"
import { changeMetadata, missingArea, parseBody, studyGate, withChange } from "@/lib/study/route-guard"
import { studyTopicCreateSchema } from "@/lib/validators/study"

const TOPIC_ADDED: AuditAction = "study.topic_added"

export const POST = withAudit(
  {
    action: TOPIC_ADDED,
    category: "admin_write",
    metadata: changeMetadata,
    target: async (_request, _ctx, response) => {
      const body = (await response?.json()) as { topic?: { id: string; title: string } } | undefined
      return body?.topic && { type: "study_topic", id: body.topic.id, label: body.topic.title }
    },
  },
  async (request) => {
    const gate = await studyGate(request)
    if (gate instanceof Response) return gate
    const body = await parseBody(request, studyTopicCreateSchema)
    if (body instanceof Response) return body
    const gone = await missingArea(gate.businessId, [body.data.body_area])
    if (gone) return gone
    const { topic, result } = await addStudyTopic(gate.businessId, body.data, gate.userId)
    if (result === "exists") {
      const error =
        topic.status === "kept"
          ? `"${topic.title}" is already in your list.`
          : `"${topic.title}" is already in your list, as a suggestion. Press Keep next to it.`
      return NextResponse.json({ error }, { status: 409 })
    }
    const restored = result === "restored"
    return withChange(
      NextResponse.json({ topic, restored }, { status: restored ? 200 : 201 }),
      restored ? "topic_restored" : "topic_added",
    )
  },
)
