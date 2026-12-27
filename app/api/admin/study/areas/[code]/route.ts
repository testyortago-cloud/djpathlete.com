// app/api/admin/study/areas/[code]/route.ts — deletes a body area of the coach's own. One of the eight cannot be deleted.
import { withAudit } from "@/lib/audit/with-audit"
import type { AuditAction } from "@/lib/audit/actions"
import { deleteStudyArea } from "@/lib/db/study-areas"
import { isBodyAreaCode, isOwnArea } from "@/lib/study/body-areas"
import { noContent, notFound, studyGate } from "@/lib/study/route-guard"

const AREA_DELETED: AuditAction = "study.area_deleted"

export const DELETE = withAudit(
  {
    action: AREA_DELETED,
    category: "admin_write",
    target: async (_request, ctx) => ({ type: "study_area", id: (await ctx.params).code }),
  },
  async (request, ctx) => {
    const gate = await studyGate(request)
    if (gate instanceof Response) return gate
    const { code } = await ctx.params
    if (!isBodyAreaCode(code) || !isOwnArea(code)) return notFound()
    return (await deleteStudyArea(gate.businessId, code)) ? noContent() : notFound()
  },
)
