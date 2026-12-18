// app/api/admin/study/files/[id]/transcript/route.ts — Darren pastes a Loom's transcript (copied from Loom's transcript
// panel, with its times). It is saved as is next to the file's reading and the file is sent to be read; the reader
// (functions/src/study/read-loom.ts) parses it. Pasting again replaces it and reads the file again.
import { NextResponse } from "next/server"
import { z } from "zod"
import { withAudit } from "@/lib/audit/with-audit"
import type { AuditAction } from "@/lib/audit/actions"
import { STUDY_READABLE_FROM, claimStudyFilesForProcessing, getStudyFile } from "@/lib/db/study-files"
import { getAdminStorage } from "@/lib/firebase-admin"
import { START_FAILED, failClaimedFile, sendClaimedFiles } from "@/lib/study/start-processing"
import { idTarget, notFound, parseWith, studyGate } from "@/lib/study/route-guard"

const TRANSCRIPT_SAVED: AuditAction = "study.loom_transcript_saved"

const MAX_TRANSCRIPT_CHARS = 200_000
const NOT_LOOM = "Only a Loom link takes a pasted transcript."
const TOO_LONG = "That's too long for one Loom. Paste one video's transcript at a time."
const SAVE_FAILED = "We couldn't save the transcript. Paste it again."

const schema = z.object({
  text: z.string().trim().min(1, "Paste the transcript first.").max(MAX_TRANSCRIPT_CHARS, TOO_LONG),
})

export const PUT = withAudit(
  { action: TRANSCRIPT_SAVED, category: "admin_write", target: idTarget("study_file") },
  async (request, ctx) => {
    const gate = await studyGate(request)
    if (gate instanceof Response) return gate
    const { id } = await ctx.params
    if (!z.guid().safeParse(id).success) return notFound()
    const raw = await request.json().catch(() => null)
    const file = await getStudyFile(gate.businessId, id)
    if (!file) return notFound()
    if (file.kind !== "loom") return NextResponse.json({ error: NOT_LOOM }, { status: 400 })
    const body = parseWith(schema, raw)
    if (body instanceof Response) return body
    // Claim, then save, then queue. Only the request that holds the claim may write transcript.txt, so a refused paste
    // changes nothing; and the task that reads the file is not queued until the text is there. (On the dev clone there is
    // no queue: the local runner could start in between, and would say to paste again or read the older text.)
    const claimed = await claimStudyFilesForProcessing(gate.businessId, [id], [...STUDY_READABLE_FROM, "ready"])
    if (!claimed.length) return NextResponse.json({ error: "This file is already being read." }, { status: 409 })

    // Built from the row's own business, course and id, never from anything the request supplied.
    const path = `study/${file.business_id}/${file.course_id}/${file.id}/transcript.txt`
    try {
      await getAdminStorage()
        .bucket()
        .file(path)
        .save(body.data.text, { contentType: "text/plain; charset=utf-8", resumable: false })
    } catch (err) {
      console.error(`[study] could not save the transcript of file ${id}`, err)
      await failClaimedFile(gate.businessId, id, SAVE_FAILED)
      return NextResponse.json({ error: SAVE_FAILED }, { status: 502 })
    }

    const { failed } = await sendClaimedFiles(gate.businessId, claimed)
    if (failed) return NextResponse.json({ error: START_FAILED }, { status: 502 })
    return NextResponse.json({ status: "processing" })
  },
)
