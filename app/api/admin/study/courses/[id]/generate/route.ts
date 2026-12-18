// app/api/admin/study/courses/[id]/generate/route.ts — a course's overview, report or audio. GET says what it would cost and spends
// nothing; POST starts it, and only with `confirm: true` and the cost the dialog showed. If it would now cost more (a
// file finished being read meanwhile), POST refuses and answers the new cost for the dialog to show.
import { NextResponse } from "next/server"
import { z } from "zod"
import { withAudit } from "@/lib/audit/with-audit"
import type { AuditAction } from "@/lib/audit/actions"
import { getStudyCourse } from "@/lib/db/study-courses"
import { claimStudyOutput, getStudyOutput, type StudyOutput, type WriteUpKind } from "@/lib/db/study-outputs"
import { REPORT_FIRST } from "@/lib/study/audio-view"
import { loadWriteUpPlan } from "@/lib/study/report-plan"
import { idTarget, notFound, parseBody, parseWith, studyGate } from "@/lib/study/route-guard"
import { sendStudyOutput } from "@/lib/study/start-generating"
import { studyGenerateQuerySchema, studyGenerateSchema } from "@/lib/validators/study"

const STARTED: Record<WriteUpKind, AuditAction> = {
  overview: "study.overview_started",
  report: "study.report_started",
  audio: "study.audio_started",
}
const conflict = (error: string) => NextResponse.json({ error }, { status: 409 })
const alreadyRunning = (kind: WriteUpKind) => `The ${kind} is already being ${kind === "audio" ? "made" : "written"}.`
const nothingToCarryOn = (kind: WriteUpKind) => `This ${kind} has changed since you opened this. Please check it again.`
const COST_CHANGED = "The cost has changed. Please check it again."
/** Why there is nothing to make it from. The audio is made from the report, the other two from the files. */
const nothingToUse = (kind: WriteUpKind) =>
  kind === "audio" ? REPORT_FIRST : "None of this course's files have been read yet."

/** What Try again would carry on from; null when the next run starts from nothing. claimStudyOutput has the same rule. */
const draftToResume = (output: StudyOutput<WriteUpKind> | null) => (output?.status === "failed" ? output.draft : null)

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
    loadWriteUpPlan(kind, gate.businessId, id),
    getStudyOutput(gate.businessId, id, kind),
  ])
  if (!plan.parts.length) return conflict(nothingToUse(kind))
  const draft = draftToResume(output)
  return NextResponse.json({
    estimate: plan.estimate(draft),
    unreadFiles: plan.unreadFiles,
    resumes: draft !== null,
  })
}

const start: Parameters<typeof withAudit>[1] = async (request, ctx) => {
  const gate = await studyGate(request)
  if (gate instanceof Response) return gate
  const { id } = await ctx.params
  if (!z.guid().safeParse(id).success) return notFound()
  const body = await parseBody(request, studyGenerateSchema)
  if (body instanceof Response) return body
  const { kind, mode, shownUsd } = body.data
  if (!(await getStudyCourse(gate.businessId, id))) return notFound()
  const [plan, output] = await Promise.all([
    loadWriteUpPlan(kind, gate.businessId, id),
    getStudyOutput(gate.businessId, id, kind),
  ])
  if (!plan.parts.length) return conflict(nothingToUse(kind))

  const resumes = mode === "resume"
  const draft = resumes ? draftToResume(output) : null
  if (resumes && !draft) return conflict(nothingToCarryOn(kind))
  const estimate = plan.estimate(draft)
  // A cent dearer or more. The tiny step keeps floating point from hiding an exact cent.
  if (estimate.usd - shownUsd >= 0.01 - 1e-9) {
    return NextResponse.json({ error: COST_CHANGED, estimate, unreadFiles: plan.unreadFiles, resumes }, { status: 409 })
  }

  const run = await claimStudyOutput(gate.businessId, { courseId: id, kind, mode, userId: gate.userId })
  if (!run) return conflict(resumes ? nothingToCarryOn(kind) : alreadyRunning(kind))
  const problem = await sendStudyOutput(gate.businessId, run)
  if (problem) return NextResponse.json({ error: problem }, { status: 502 })
  return NextResponse.json({ status: "queued" })
}

/**
 * The audit row's action depends on the kind, so the kind is read before the handler runs. A refused kind has no action
 * of its own: it goes under the overview's, as it always has, and the row's `kind` says what was really asked for.
 */
export const POST: typeof start = async (request, ctx) => {
  const asked = (await request
    .clone()
    .json()
    .catch(() => null)) as { kind?: unknown } | null
  const kind = typeof asked?.kind === "string" ? asked.kind.slice(0, 40) : null
  const action = kind && Object.hasOwn(STARTED, kind) ? STARTED[kind as WriteUpKind] : STARTED.overview
  return withAudit(
    { action, category: "admin_write", target: idTarget("study_course"), metadata: () => ({ kind }) },
    start,
  )(request, ctx)
}
