// app/api/admin/study/topics/[id]/checked/route.ts — marks a topic's page as checked by whoever asks (PUT), or undoes it
// (DELETE). Both are for one text: the page the person is looking at, named by when it was made.
import { NextResponse } from "next/server"
import { z } from "zod"
import { withAudit } from "@/lib/audit/with-audit"
import type { AuditAction } from "@/lib/audit/actions"
import { setStudyTopicCheck } from "@/lib/db/study-outputs"
import { getStudyTopic } from "@/lib/db/study-topics"
import { idTarget, noContent, notFound, parseBody, studyGate } from "@/lib/study/route-guard"
import { studyTopicCheckSchema } from "@/lib/validators/study"

const PAGE_CHECKED: AuditAction = "study.topic_page_checked"
const PAGE_UNCHECKED: AuditAction = "study.topic_page_unchecked"
const MADE_AGAIN = "This page is being made again, or has been since you opened it. Read the new one first."

const handler = (action: AuditAction, checks: boolean) =>
  withAudit({ action, category: "admin_write", target: idTarget("study_topic") }, async (request, ctx) => {
    const gate = await studyGate(request)
    if (gate instanceof Response) return gate
    const { id } = await ctx.params
    if (!z.guid().safeParse(id).success) return notFound()
    const body = await parseBody(request, studyTopicCheckSchema)
    if (body instanceof Response) return body
    const { businessId, userId } = gate
    const topic = await getStudyTopic(businessId, id)
    if (!topic || topic.status === "dismissed") return notFound()
    const done = await setStudyTopicCheck(businessId, id, body.data.generated_at, checks ? userId : null)
    return done ? noContent() : NextResponse.json({ error: MADE_AGAIN }, { status: 409 })
  })

export const PUT = handler(PAGE_CHECKED, true)
export const DELETE = handler(PAGE_UNCHECKED, false)
