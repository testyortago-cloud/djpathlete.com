// app/api/admin/study/areas/[code]/route.ts — deletes a body area of the coach's own. One of the eight cannot be deleted.
import { NextResponse } from "next/server"
import { withAudit } from "@/lib/audit/with-audit"
import type { AuditAction } from "@/lib/audit/actions"
import { deleteStudyArea } from "@/lib/db/study-areas"
import { listStudyFileSummaries } from "@/lib/db/study-files"
import { isBodyAreaCode, isOwnArea } from "@/lib/study/body-areas"
import { noContent, notFound, studyGate } from "@/lib/study/route-guard"

const AREA_DELETED: AuditAction = "study.area_deleted"
/** One that is being read now would come back with the area that is gone. */
const BEING_READ = "Study is reading your files at the moment. Delete the area when that is done."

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
    if ((await listStudyFileSummaries(gate.businessId)).some((f) => f.status === "processing")) {
      return NextResponse.json({ error: BEING_READ }, { status: 409 })
    }
    return (await deleteStudyArea(gate.businessId, code)) ? noContent() : notFound()
  },
)
