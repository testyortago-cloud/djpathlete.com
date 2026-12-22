// app/api/admin/study/courses/[id]/process/route.ts — "Read files": send every file in the course that is waiting or
// failed to be read. An unreadable file is sent again only by its own Try again. Answers how many went.
import { NextResponse } from "next/server"
import { z } from "zod"
import { withAudit } from "@/lib/audit/with-audit"
import type { AuditAction } from "@/lib/audit/actions"
import { getStudyCourse } from "@/lib/db/study-courses"
import { claimStudyFilesForProcessing, listStudyFiles } from "@/lib/db/study-files"
import { COURSE_READS_FROM, START_FAILED, readFilesSends, sendClaimedFiles } from "@/lib/study/start-processing"
import { idTarget, notFound, studyGate } from "@/lib/study/route-guard"

const PROCESSING_STARTED: AuditAction = "study.file_processing_started"

export const POST = withAudit(
  { action: PROCESSING_STARTED, category: "admin_write", target: idTarget("study_course") },
  async (request, ctx) => {
    const gate = await studyGate(request)
    if (gate instanceof Response) return gate
    const { id } = await ctx.params
    if (!z.guid().safeParse(id).success) return notFound()
    if (!(await getStudyCourse(gate.businessId, id))) return notFound()

    const eligible = (await listStudyFiles(gate.businessId, id)).filter(readFilesSends).map((f) => f.id)
    if (!eligible.length) return NextResponse.json({ queued: 0, failed: 0 })
    const claimed = await claimStudyFilesForProcessing(gate.businessId, eligible, COURSE_READS_FROM)
    const result = await sendClaimedFiles(gate.businessId, claimed)
    if (result.failed && !result.queued) return NextResponse.json({ error: START_FAILED }, { status: 502 })
    return NextResponse.json(result)
  },
)
