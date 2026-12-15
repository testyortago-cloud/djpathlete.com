// app/api/admin/study/courses/[id]/modules/route.ts — add a module to a course; reorder a course's modules.
import { NextResponse } from "next/server"
import { withAudit } from "@/lib/audit/with-audit"
import type { AuditAction } from "@/lib/audit/actions"
import { getStudyCourse } from "@/lib/db/study-courses"
import { createStudyModule, reorderStudyModules } from "@/lib/db/study-modules"
import { studyReorderSchema, studyTitleSchema } from "@/lib/validators/study"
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
const audit = { action: COURSE_UPDATED, category: "admin_write" as const, target: idTarget("study_course"), metadata: changeMetadata }

export const POST = withAudit(audit, async (request, ctx) => {
  const gate = await studyGate(request)
  if (gate instanceof Response) return gate
  const { id } = await ctx.params
  const body = await parseBody(request, studyTitleSchema)
  if (body instanceof Response) return body
  if (!(await getStudyCourse(gate.businessId, id))) return notFound()
  try {
    const module = await createStudyModule(gate.businessId, { course_id: id, title: body.data.title })
    return withChange(NextResponse.json({ module }, { status: 201 }), "module_created")
  } catch (err) {
    if (isNotFound(err)) return notFound()
    throw err
  }
})

export const PUT = withAudit(audit, async (request, ctx) => {
  const gate = await studyGate(request)
  if (gate instanceof Response) return gate
  const { id } = await ctx.params
  const body = await parseBody(request, studyReorderSchema)
  if (body instanceof Response) return body
  if (!(await getStudyCourse(gate.businessId, id))) return notFound()
  await reorderStudyModules(gate.businessId, id, body.data.ids)
  return withChange(noContent(), "modules_reordered")
})
