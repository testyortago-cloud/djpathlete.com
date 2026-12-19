// app/api/admin/study/topics/[id]/generate/route.ts — a topic's page, written from all the courses. GET says what it would
// cost and spends nothing; POST starts it, and only with `confirm: true` and the cost the dialog showed. Like the
// course one (courses/[id]/generate), except that a suggested topic is kept when its page is started.
import { NextResponse } from "next/server"
import { z } from "zod"
import { withAudit } from "@/lib/audit/with-audit"
import type { AuditAction } from "@/lib/audit/actions"
import { claimStudyOutput, getStudyTopicOutput } from "@/lib/db/study-outputs"
import { getStudyTopic, keepStudyTopic } from "@/lib/db/study-topics"
import { COST_CHANGED, costsMore } from "@/lib/study/estimate"
import { idTarget, notFound, parseBody, studyGate } from "@/lib/study/route-guard"
import { sendStudyOutput } from "@/lib/study/start-generating"
import { estimateTopic, loadTopicPlan } from "@/lib/study/topic-plan"
import { studyTopicGenerateSchema } from "@/lib/validators/study"

const PAGE_STARTED: AuditAction = "study.topic_page_started"
/** The same sentence as NO_COURSE_READ in functions/src/study/generate-topic.ts. */
const NOTHING_READ = "None of your files have been read yet. Read a course's files first."
const REMOVED = "You removed this topic. Add it again under the same name, then make its page."
const ALREADY_RUNNING = "This page is already being written. It will be here when it is done."
const NOTHING_TO_CARRY_ON =
  "This page has changed since you opened it. Look at it as it is now before you make it again."
const conflict = (error: string) => NextResponse.json({ error }, { status: 409 })

/** The topic and what its page would be written from, or the answer that says why there will be none. */
async function load(businessId: string, id: string) {
  if (!z.guid().safeParse(id).success) return notFound()
  const topic = await getStudyTopic(businessId, id)
  if (!topic) return notFound()
  if (topic.status === "dismissed") return conflict(REMOVED)
  const [plan, output] = await Promise.all([loadTopicPlan(businessId), getStudyTopicOutput(businessId, id)])
  if (!plan.courses.length) return conflict(NOTHING_READ)
  // What Try again would carry on from; null when the next run starts from nothing. claimStudyOutput has the same rule.
  return { topic, plan, draft: output?.status === "failed" ? output.draft : null }
}

export async function GET(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const gate = await studyGate(request)
  if (gate instanceof Response) return gate
  const loaded = await load(gate.businessId, (await ctx.params).id)
  if (loaded instanceof Response) return loaded
  const { plan, draft } = loaded
  return NextResponse.json({
    estimate: estimateTopic(plan, draft),
    unreadFiles: plan.unreadFiles,
    resumes: draft !== null,
  })
}

export const POST = withAudit(
  { action: PAGE_STARTED, category: "admin_write", target: idTarget("study_topic") },
  async (request, ctx) => {
    const gate = await studyGate(request)
    if (gate instanceof Response) return gate
    const { id } = await ctx.params
    const body = await parseBody(request, studyTopicGenerateSchema)
    if (body instanceof Response) return body
    const { mode, shownUsd } = body.data
    const loaded = await load(gate.businessId, id)
    if (loaded instanceof Response) return loaded
    const { topic, plan } = loaded

    const resumes = mode === "resume"
    const draft = resumes ? loaded.draft : null
    if (resumes && !draft) return conflict(NOTHING_TO_CARRY_ON)
    const estimate = estimateTopic(plan, draft)
    if (costsMore(estimate, shownUsd)) {
      const { unreadFiles } = plan
      return NextResponse.json({ error: COST_CHANGED, estimate, unreadFiles, resumes }, { status: 409 })
    }

    const run = await claimStudyOutput(gate.businessId, { kind: "topic", topicId: id, mode, userId: gate.userId })
    if (!run) return conflict(resumes ? NOTHING_TO_CARRY_ON : ALREADY_RUNNING)
    // Before it is sent: a page that could not be sent was still asked for. The run is claimed by now, so it is sent
    // even when this fails: left unsent, it would hold the page as "being written" for hours.
    if (topic.status === "suggested") {
      try {
        await keepStudyTopic(gate.businessId, id)
      } catch (err) {
        console.error(`[study] topic ${id} could not be kept:`, err)
      }
    }
    const problem = await sendStudyOutput(gate.businessId, run)
    if (problem) return NextResponse.json({ error: problem }, { status: 502 })
    return NextResponse.json({ status: "queued" })
  },
)
