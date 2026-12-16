// app/api/admin/study/files/[id]/process/route.ts — send one file to be read ("Try again" on the course page).
import { NextResponse } from "next/server"
import { z } from "zod"
import { withAudit } from "@/lib/audit/with-audit"
import type { AuditAction } from "@/lib/audit/actions"
import { claimStudyFilesForProcessing, getStudyFile } from "@/lib/db/study-files"
import { START_FAILED, processRefusal, sendClaimedFiles } from "@/lib/study/start-processing"
import { idTarget, notFound, studyGate } from "@/lib/study/route-guard"

const PROCESSING_STARTED: AuditAction = "study.file_processing_started"

export const POST = withAudit(
  { action: PROCESSING_STARTED, category: "admin_write", target: idTarget("study_file") },
  async (request, ctx) => {
    const gate = await studyGate(request)
    if (gate instanceof Response) return gate
    const { id } = await ctx.params
    if (!z.guid().safeParse(id).success) return notFound()
    const file = await getStudyFile(gate.businessId, id)
    if (!file) return notFound()

    const refusal = processRefusal(file)
    if (refusal) return NextResponse.json({ error: refusal }, { status: 409 })
    const claimed = await claimStudyFilesForProcessing(gate.businessId, [id])
    if (!claimed.length) return NextResponse.json({ error: "This file is already being read." }, { status: 409 })

    const { failed } = await sendClaimedFiles(gate.businessId, claimed)
    if (failed) return NextResponse.json({ error: START_FAILED }, { status: 502 })
    return NextResponse.json({ status: "processing" })
  },
)
