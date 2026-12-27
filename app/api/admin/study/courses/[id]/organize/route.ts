// app/api/admin/study/courses/[id]/organize/route.ts — saves which module each file of a course is in, as it is on the
// screen. Files that are in a lesson stay where they are.
import { z } from "zod"
import { withAudit } from "@/lib/audit/with-audit"
import type { AuditAction } from "@/lib/audit/actions"
import { getStudyCourse } from "@/lib/db/study-courses"
import { arrangeStudyFiles } from "@/lib/db/study-folders"
import {
  changeMetadata,
  changedSince,
  idTarget,
  noContent,
  notFound,
  parseBody,
  studyGate,
  withChange,
} from "@/lib/study/route-guard"
import { studyArrangeSchema } from "@/lib/validators/study"

const FILES_ARRANGED: AuditAction = "study.files_arranged"

export const PUT = withAudit(
  { action: FILES_ARRANGED, category: "admin_write", metadata: changeMetadata, target: idTarget("study_course") },
  async (request, ctx) => {
    const gate = await studyGate(request)
    if (gate instanceof Response) return gate
    const { id } = await ctx.params
    if (!z.guid().safeParse(id).success) return notFound()
    const body = await parseBody(request, studyArrangeSchema)
    if (body instanceof Response) return body
    if (!(await getStudyCourse(gate.businessId, id))) return notFound()
    if (!(await arrangeStudyFiles(gate.businessId, id, body.data))) return changedSince()
    return withChange(noContent(), `${body.data.groups.length} modules`)
  },
)
