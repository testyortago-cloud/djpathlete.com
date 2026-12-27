// app/api/admin/study/organize/route.ts — saves which folder each course is in, as it is on the screen.
import { withAudit } from "@/lib/audit/with-audit"
import type { AuditAction } from "@/lib/audit/actions"
import { arrangeStudyCourses } from "@/lib/db/study-folders"
import { changeMetadata, changedSince, noContent, parseBody, studyGate, withChange } from "@/lib/study/route-guard"
import { studyArrangeSchema } from "@/lib/validators/study"

const COURSES_ARRANGED: AuditAction = "study.courses_arranged"

export const PUT = withAudit(
  { action: COURSES_ARRANGED, category: "admin_write", metadata: changeMetadata },
  async (request) => {
    const gate = await studyGate(request)
    if (gate instanceof Response) return gate
    const body = await parseBody(request, studyArrangeSchema)
    if (body instanceof Response) return body
    if (!(await arrangeStudyCourses(gate.businessId, body.data))) return changedSince()
    return withChange(noContent(), `${body.data.groups.length} folders`)
  },
)
