// app/api/admin/study/courses/[id]/route.ts — one course with everything in it; edit; delete.
import { NextResponse } from "next/server"
import { withAudit } from "@/lib/audit/with-audit"
import type { AuditAction } from "@/lib/audit/actions"
import { deleteStudyCourse, getStudyCourse, updateStudyCourse } from "@/lib/db/study-courses"
import { listStudyModules } from "@/lib/db/study-modules"
import { listStudyLessonsForCourse } from "@/lib/db/study-lessons"
import { listStudyFiles } from "@/lib/db/study-files"
import { getAdminStorage } from "@/lib/firebase-admin"
import { studyCourseUpdateSchema } from "@/lib/validators/study"
import { idTarget, isNotFound, missingArea, noContent, notFound, parseBody, studyGate } from "@/lib/study/route-guard"

const COURSE_UPDATED: AuditAction = "study.course_updated"
const COURSE_DELETED: AuditAction = "study.course_deleted"

type Ctx = { params: Promise<Record<string, string>> }

export async function GET(request: Request, ctx: Ctx) {
  const gate = await studyGate(request)
  if (gate instanceof Response) return gate
  const { id } = await ctx.params
  const course = await getStudyCourse(gate.businessId, id)
  if (!course) return notFound()
  const [modules, lessons, files] = await Promise.all([
    listStudyModules(gate.businessId, id),
    listStudyLessonsForCourse(gate.businessId, id),
    listStudyFiles(gate.businessId, id),
  ])
  return NextResponse.json({ course, modules, lessons, files })
}

export const PATCH = withAudit(
  { action: COURSE_UPDATED, category: "admin_write", target: idTarget("study_course") },
  async (request, ctx) => {
    const gate = await studyGate(request)
    if (gate instanceof Response) return gate
    const { id } = await ctx.params
    const body = await parseBody(request, studyCourseUpdateSchema)
    if (body instanceof Response) return body
    if (!(await getStudyCourse(gate.businessId, id))) return notFound()
    const gone = await missingArea(gate.businessId, body.data.body_areas ?? [])
    if (gone) return gone
    try {
      return NextResponse.json({ course: await updateStudyCourse(gate.businessId, id, body.data) })
    } catch (err) {
      if (isNotFound(err)) return notFound()
      throw err
    }
  },
)

export const DELETE = withAudit(
  { action: COURSE_DELETED, category: "admin_write", target: idTarget("study_course") },
  async (request, ctx) => {
    const gate = await studyGate(request)
    if (gate instanceof Response) return gate
    const { id } = await ctx.params
    const course = await getStudyCourse(gate.businessId, id)
    if (!course) return notFound()

    // The files go with the row (cascade), so read their paths first. Storage comes after the row: a failed
    // object delete leaves an orphan in the bucket, where the other order leaves rows pointing at nothing.
    const paths = (await listStudyFiles(gate.businessId, id)).map((f) => f.storage_path).filter((p): p is string => !!p)
    await deleteStudyCourse(gate.businessId, id)

    const bucket = getAdminStorage().bucket()
    await Promise.all(
      paths.map((path) =>
        bucket
          .file(path)
          .delete({ ignoreNotFound: true })
          .catch((err: unknown) => console.error("[study] could not delete storage object", path, err)),
      ),
    )
    // Everything else the course owns in Storage: each file's read folder (pages.json, page pictures), and any
    // original the list above missed (uploads live under this prefix too). Built from the row, never the request.
    const folder = `study/${course.business_id}/${course.id}/`
    await bucket
      .deleteFiles({ prefix: folder })
      .catch((err: unknown) => console.error("[study] could not delete the course folder", folder, err))
    return noContent()
  },
)
