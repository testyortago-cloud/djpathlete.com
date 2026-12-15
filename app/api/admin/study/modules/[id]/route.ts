// app/api/admin/study/modules/[id]/route.ts — rename or delete a module.
import { NextResponse } from "next/server"
import { withAudit } from "@/lib/audit/with-audit"
import type { AuditAction } from "@/lib/audit/actions"
import { deleteStudyModule, getStudyModule, renameStudyModule } from "@/lib/db/study-modules"
import { studyTitleSchema } from "@/lib/validators/study"
import {
  changeMetadata,
  idTarget,
  isNotFound,
  noContent,
  notFound,
  parseBody,
  studyGate,
  withChange,
} from "@/lib/study/route-guard"

const COURSE_UPDATED: AuditAction = "study.course_updated"
const audit = { action: COURSE_UPDATED, category: "admin_write" as const, target: idTarget("study_module"), metadata: changeMetadata }

export const PATCH = withAudit(audit, async (request, ctx) => {
  const gate = await studyGate(request)
  if (gate instanceof Response) return gate
  const { id } = await ctx.params
  const body = await parseBody(request, studyTitleSchema)
  if (body instanceof Response) return body
  if (!(await getStudyModule(gate.businessId, id))) return notFound()
  try {
    const module = await renameStudyModule(gate.businessId, id, body.data.title)
    return withChange(NextResponse.json({ module }), "module_renamed")
  } catch (err) {
    if (isNotFound(err)) return notFound()
    throw err
  }
})

export const DELETE = withAudit(audit, async (request, ctx) => {
  const gate = await studyGate(request)
  if (gate instanceof Response) return gate
  const { id } = await ctx.params
  if (!(await getStudyModule(gate.businessId, id))) return notFound()
  await deleteStudyModule(gate.businessId, id)
  return withChange(noContent(), "module_deleted")
})
