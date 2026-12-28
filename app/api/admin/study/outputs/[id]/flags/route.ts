// app/api/admin/study/outputs/[id]/flags/route.ts — flags one line of a finished write-up as reading wrong, with a note
// (PUT), or takes that off (DELETE). The line itself says which one it is: a write-up has no ids for its lines.
import { NextResponse } from "next/server"
import { z } from "zod"
import { withAudit } from "@/lib/audit/with-audit"
import type { AuditAction } from "@/lib/audit/actions"
import { deleteStudyLineFlag, saveStudyLineFlag } from "@/lib/db/study-line-flags"
import { getStudyOutputContent } from "@/lib/db/study-outputs"
import { shownLines } from "@/lib/study/report-view"
import { idTarget, noContent, notFound, parseBody, studyGate } from "@/lib/study/route-guard"
import { studyLineFlagSchema } from "@/lib/validators/study"

const LINE_FLAGGED: AuditAction = "study.line_flagged"
const LINE_UNFLAGGED: AuditAction = "study.line_unflagged"
const audit = { category: "admin_write" as const, target: idTarget("study_output") }
const MADE_AGAIN = "This was made again since you opened it, and that line has changed."

export const PUT = withAudit({ ...audit, action: LINE_FLAGGED }, async (request, ctx) => {
  const gate = await studyGate(request)
  if (gate instanceof Response) return gate
  const { id } = await ctx.params
  if (!z.guid().safeParse(id).success) return notFound()
  const body = await parseBody(request, studyLineFlagSchema)
  if (body instanceof Response) return body
  const output = await getStudyOutputContent(gate.businessId, id)
  if (!output) return notFound()
  if (!shownLines(output.content).includes(body.data.line))
    return NextResponse.json({ error: MADE_AGAIN }, { status: 409 })
  await saveStudyLineFlag(gate.businessId, id, body.data, gate.userId)
  return noContent()
})

export const DELETE = withAudit({ ...audit, action: LINE_UNFLAGGED }, async (request, ctx) => {
  const gate = await studyGate(request)
  if (gate instanceof Response) return gate
  const { id } = await ctx.params
  if (!z.guid().safeParse(id).success) return notFound()
  const body = await parseBody(request, studyLineFlagSchema)
  if (body instanceof Response) return body
  await deleteStudyLineFlag(gate.businessId, id, body.data.line)
  return noContent()
})
