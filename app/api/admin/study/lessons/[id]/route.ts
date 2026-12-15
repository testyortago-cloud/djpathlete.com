// app/api/admin/study/lessons/[id]/route.ts — rename or delete a lesson.
import { NextResponse } from "next/server"
import { withAudit } from "@/lib/audit/with-audit"
import type { AuditAction } from "@/lib/audit/actions"
import { deleteStudyLesson, getStudyLesson, renameStudyLesson } from "@/lib/db/study-lessons"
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
const audit = { action: COURSE_UPDATED, category: "admin_write" as const, target: idTarget("study_lesson"), metadata: changeMetadata }

export const PATCH = withAudit(audit, async (request, ctx) => {
  const gate = await studyGate(request)
  if (gate instanceof Response) return gate
  const { id } = await ctx.params
  const body = await parseBody(request, studyTitleSchema)
  if (body instanceof Response) return body
  if (!(await getStudyLesson(gate.businessId, id))) return notFound()
  try {
    const lesson = await renameStudyLesson(gate.businessId, id, body.data.title)
    return withChange(NextResponse.json({ lesson }), "lesson_renamed")
  } catch (err) {
    if (isNotFound(err)) return notFound()
    throw err
  }
})

export const DELETE = withAudit(audit, async (request, ctx) => {
  const gate = await studyGate(request)
  if (gate instanceof Response) return gate
  const { id } = await ctx.params
  if (!(await getStudyLesson(gate.businessId, id))) return notFound()
  await deleteStudyLesson(gate.businessId, id)
  return withChange(noContent(), "lesson_deleted")
})
