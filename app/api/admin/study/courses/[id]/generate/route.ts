// app/api/admin/study/courses/[id]/generate/route.ts — a course's overview. GET says what it would cost and spends
// nothing; POST starts it, and only with `confirm: true`, which the dialog sends after showing that cost.
import { NextResponse } from "next/server"
import { z } from "zod"
import { withAudit } from "@/lib/audit/with-audit"
import type { AuditAction } from "@/lib/audit/actions"
import { getStudyCourse } from "@/lib/db/study-courses"
import { claimStudyOutput, getStudyOutput } from "@/lib/db/study-outputs"
import { estimateOverview, loadOverviewPlan } from "@/lib/study/overview-plan"
import { idTarget, notFound, parseBody, parseWith, studyGate } from "@/lib/study/route-guard"
import { sendStudyOutput } from "@/lib/study/start-generating"
import { studyGenerateQuerySchema, studyGenerateSchema } from "@/lib/validators/study"

const OVERVIEW_STARTED: AuditAction = "study.overview_started"
const conflict = (error: string) => NextResponse.json({ error }, { status: 409 })
const ALREADY_RUNNING = "The overview is already being written."
const NOTHING_READ = "None of this course's files have been read yet."

export async function GET(request: Request, ctx: { params: Promise<{ id: string }> }) {
  const gate = await studyGate(request)
  if (gate instanceof Response) return gate
  const { id } = await ctx.params
  if (!z.guid().safeParse(id).success) return notFound()
  const query = parseWith(studyGenerateQuerySchema, Object.fromEntries(new URL(request.url).searchParams))
  if (query instanceof Response) return query
  const { kind } = query.data
  if (!(await getStudyCourse(gate.businessId, id))) return notFound()

  const [plan, output] = await Promise.all([
    loadOverviewPlan(gate.businessId, id),
    getStudyOutput(gate.businessId, id, kind),
  ])
  if (!plan.parts.length) return conflict(NOTHING_READ)
  // Only a failed run is carried on. "Make again" on a finished overview starts from nothing.
  const resumes = output?.status === "failed"
  return NextResponse.json({
    estimate: estimateOverview(plan.parts, resumes ? output.draft : null),
    unreadFiles: plan.unreadFiles,
    resumes,
  })
}

export const POST = withAudit(
  { action: OVERVIEW_STARTED, category: "admin_write", target: idTarget("study_course") },
  async (request, ctx) => {
    const gate = await studyGate(request)
    if (gate instanceof Response) return gate
    const { id } = await ctx.params
    if (!z.guid().safeParse(id).success) return notFound()
    const body = await parseBody(request, studyGenerateSchema)
    if (body instanceof Response) return body
    const { kind, mode } = body.data
    if (!(await getStudyCourse(gate.businessId, id))) return notFound()
    if (!(await loadOverviewPlan(gate.businessId, id)).parts.length) return conflict(NOTHING_READ)

    const run = await claimStudyOutput(gate.businessId, { courseId: id, kind, mode, userId: gate.userId })
    if (!run) return conflict(ALREADY_RUNNING)
    const problem = await sendStudyOutput(gate.businessId, run)
    if (problem) return NextResponse.json({ error: problem }, { status: 502 })
    return NextResponse.json({ status: "queued" })
  },
)
