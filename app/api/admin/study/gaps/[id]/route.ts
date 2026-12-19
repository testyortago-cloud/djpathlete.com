// app/api/admin/study/gaps/[id]/route.ts — dismisses a gap, or puts a dismissed one back on the list.
import { z } from "zod"
import { withAudit } from "@/lib/audit/with-audit"
import type { AuditAction } from "@/lib/audit/actions"
import { setStudyGapStatus } from "@/lib/db/study-questions"
import { idTarget, noContent, notFound, parseBody, studyGate } from "@/lib/study/route-guard"
import { studyGapStatusSchema } from "@/lib/validators/study"

const handler = (action: AuditAction) =>
  withAudit({ action, category: "admin_write", target: idTarget("study_gap") }, async (request, ctx) => {
    const gate = await studyGate(request)
    if (gate instanceof Response) return gate
    const { id } = await ctx.params
    if (!z.guid().safeParse(id).success) return notFound()
    const body = await parseBody(request, studyGapStatusSchema)
    if (body instanceof Response) return body
    return (await setStudyGapStatus(gate.businessId, id, body.data.status)) ? noContent() : notFound()
  })
const dismiss = handler("study.gap_dismissed")
const reopen = handler("study.gap_reopened")

/** withAudit takes one action, and here the body says which, so a copy of it is read first. The handler checks it. */
export const PATCH: typeof dismiss = async (request, ctx) => {
  const body = await request
    .clone()
    .json()
    .catch(() => null)
  return (["open", "drafted"].includes(body?.status) ? reopen : dismiss)(request, ctx)
}
