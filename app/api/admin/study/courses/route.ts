// app/api/admin/study/courses/route.ts — list and create Study courses (the coach-only course library).
import { NextResponse } from "next/server"
import { withAudit } from "@/lib/audit/with-audit"
import type { AuditAction } from "@/lib/audit/actions"
import { createStudyCourse, listStudyCourses } from "@/lib/db/study-courses"
import { studyCourseCreateSchema } from "@/lib/validators/study"
import { missingArea, parseBody, studyGate } from "@/lib/study/route-guard"

const COURSE_CREATED: AuditAction = "study.course_created"

export async function GET(request: Request) {
  const gate = await studyGate(request)
  if (gate instanceof Response) return gate
  return NextResponse.json({ courses: await listStudyCourses(gate.businessId) })
}

export const POST = withAudit(
  {
    action: COURSE_CREATED,
    category: "admin_write",
    target: async (_request, _ctx, response) => {
      try {
        const body = (await response?.json()) as { course?: { id?: string; title?: string } } | undefined
        return body?.course?.id ? { type: "study_course", id: body.course.id, label: body.course.title } : undefined
      } catch {
        return undefined
      }
    },
  },
  async (request) => {
    const gate = await studyGate(request)
    if (gate instanceof Response) return gate
    const body = await parseBody(request, studyCourseCreateSchema)
    if (body instanceof Response) return body
    const gone = await missingArea(gate.businessId, body.data.body_areas)
    if (gone) return gone
    const course = await createStudyCourse(gate.businessId, body.data, gate.userId)
    return NextResponse.json({ course }, { status: 201 })
  },
)
