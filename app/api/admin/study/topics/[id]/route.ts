// app/api/admin/study/topics/[id]/route.ts — keeps a suggested topic, or removes a topic.
import { NextResponse } from "next/server"
import { z } from "zod"
import { withAudit } from "@/lib/audit/with-audit"
import type { AuditAction } from "@/lib/audit/actions"
import { keepStudyTopic, removeStudyTopic } from "@/lib/db/study-topics"
import { idTarget, noContent, notFound, parseBody, studyGate } from "@/lib/study/route-guard"
import { studyTopicKeepSchema } from "@/lib/validators/study"

const TOPIC_KEPT: AuditAction = "study.topic_kept"
const TOPIC_REMOVED: AuditAction = "study.topic_removed"
const audit = { category: "admin_write" as const, target: idTarget("study_topic") }

export const PATCH = withAudit({ ...audit, action: TOPIC_KEPT }, async (request, ctx) => {
  const gate = await studyGate(request)
  if (gate instanceof Response) return gate
  const { id } = await ctx.params
  if (!z.guid().safeParse(id).success) return notFound()
  const body = await parseBody(request, studyTopicKeepSchema)
  if (body instanceof Response) return body
  const topic = await keepStudyTopic(gate.businessId, id)
  return topic ? NextResponse.json({ topic }) : notFound()
})

export const DELETE = withAudit({ ...audit, action: TOPIC_REMOVED }, async (request, ctx) => {
  const gate = await studyGate(request)
  if (gate instanceof Response) return gate
  const { id } = await ctx.params
  if (!z.guid().safeParse(id).success) return notFound()
  return (await removeStudyTopic(gate.businessId, id)) ? noContent() : notFound()
})
