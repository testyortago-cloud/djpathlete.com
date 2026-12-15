// app/api/admin/study/modules/[id]/lessons/route.ts — add a lesson to a module; reorder a module's lessons.
import { NextResponse } from "next/server"
import { withAudit } from "@/lib/audit/with-audit"
import type { AuditAction } from "@/lib/audit/actions"
import { getStudyModule } from "@/lib/db/study-modules"
import { createStudyLesson, reorderStudyLessons } from "@/lib/db/study-lessons"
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
const audit = { action: COURSE_UPDATED, category: "admin_write" as const, target: idTarget("study_module"), metadata: changeMetadata }

export const POST = withAudit(audit, async (request, ctx) => {
  const gate = await studyGate(request)
  if (gate instanceof Response) return gate
  const { id } = await ctx.params
  const body = await parseBody(request, studyTitleSchema)
  if (body instanceof Response) return body
  if (!(await getStudyModule(gate.businessId, id))) return notFound()
  try {
    const lesson = await createStudyLesson(gate.businessId, { module_id: id, title: body.data.title })
    return withChange(NextResponse.json({ lesson }, { status: 201 }), "lesson_created")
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
  if (!(await getStudyModule(gate.businessId, id))) return notFound()
  await reorderStudyLessons(gate.businessId, id, body.data.ids)
  return withChange(noContent(), "lessons_reordered")
})
