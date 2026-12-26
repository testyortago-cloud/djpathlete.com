// app/api/admin/study/questions/[id]/route.ts — deletes a question he asked, with its answer. A gap is the same row,
// so it goes from the gap list too.
import { z } from "zod"
import { withAudit } from "@/lib/audit/with-audit"
import { deleteStudyQuestion } from "@/lib/db/study-questions"
import { idTarget, noContent, notFound, studyGate } from "@/lib/study/route-guard"

export const DELETE = withAudit(
  { action: "study.question_deleted", category: "admin_write", target: idTarget("study_question") },
  async (request, ctx) => {
    const gate = await studyGate(request)
    if (gate instanceof Response) return gate
    const { id } = await ctx.params
    if (!z.guid().safeParse(id).success) return notFound()
    return (await deleteStudyQuestion(gate.businessId, id)) ? noContent() : notFound()
  },
)
