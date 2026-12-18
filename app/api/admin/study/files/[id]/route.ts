// app/api/admin/study/files/[id]/route.ts — confirm an upload, move a file, delete a file.
import { NextResponse } from "next/server"
import { z } from "zod"
import { recordAudit } from "@/lib/audit/record"
import { withAudit } from "@/lib/audit/with-audit"
import type { AuditAction } from "@/lib/audit/actions"
import { deleteStudyFile, getStudyFile, updateStudyFile } from "@/lib/db/study-files"
import { getAdminStorage } from "@/lib/firebase-admin"
import { studySizeRefusal } from "@/lib/study/file-kinds"
import { idTarget, isNotFound, noContent, notFound, parseWith, studyGate } from "@/lib/study/route-guard"

const FILE_UPLOADED: AuditAction = "study.file_uploaded"
const COURSE_UPDATED: AuditAction = "study.course_updated"
const FILE_DELETED: AuditAction = "study.file_deleted"

type Ctx = { params: Promise<Record<string, string>> }

const confirmSchema = z.object({ status: z.literal("uploaded", 'Only "uploaded" can be set here.') }).strict()
const moveSchema = z
  .object({ module_id: z.guid().nullable().optional(), lesson_id: z.guid().nullable().optional() })
  .strict()
  .refine((v) => v.module_id !== undefined || v.lesson_id !== undefined, "Say where to move the file.")

export async function PATCH(request: Request, ctx: Ctx) {
  const gate = await studyGate(request)
  if (gate instanceof Response) return gate
  const { businessId } = gate
  const { id } = await ctx.params

  const raw = await request.json().catch(() => null)
  const isConfirm = !!raw && typeof raw === "object" && "status" in raw

  if (isConfirm) {
    const body = parseWith(confirmSchema, raw)
    if (body instanceof Response) return body
    const file = await getStudyFile(businessId, id)
    if (!file) return notFound()
    if (!file.storage_path) {
      return NextResponse.json({ error: "This file is not waiting for an upload." }, { status: 409 })
    }
    // Asked twice: the first answer was lost on the way back, and the file may even be read by now. The upload is in,
    // so say so again and change nothing.
    if (file.status !== "uploading") return NextResponse.json({ file })
    const object = getAdminStorage().bucket().file(file.storage_path)
    const [exists] = await object.exists()
    if (!exists) return NextResponse.json({ error: "The upload didn't finish. Try again." }, { status: 409 })
    const [meta] = await object.getMetadata()
    const size = Number(meta.size)
    // The size was checked when the upload was asked for, but that was the browser's word for it.
    const tooBig = file.kind === "loom" ? null : studySizeRefusal(file.kind, size)
    if (tooBig) {
      await object
        .delete({ ignoreNotFound: true })
        .catch((err: unknown) => console.error("[study] could not delete storage object", file.storage_path, err))
      return NextResponse.json({ error: tooBig }, { status: 400 })
    }
    const updated = await updateStudyFile(businessId, id, { status: "uploaded", size_bytes: size })
    await recordAudit({
      action: FILE_UPLOADED,
      category: "admin_write",
      outcome: "success",
      target: { type: "study_file", id, label: file.original_name },
      metadata: { kind: file.kind, course_id: file.course_id },
      request,
    })
    return NextResponse.json({ file: updated })
  }

  const body = parseWith(moveSchema, raw)
  if (body instanceof Response) return body
  const file = await getStudyFile(businessId, id)
  if (!file) return notFound()
  try {
    const updated = await updateStudyFile(businessId, id, body.data)
    await recordAudit({
      action: COURSE_UPDATED,
      category: "admin_write",
      outcome: "success",
      target: { type: "study_course", id: file.course_id },
      metadata: { change: "file_moved", file_id: id },
      request,
    })
    return NextResponse.json({ file: updated })
  } catch (err) {
    // The DAL's link check: a module or lesson that is not in this file's course and business.
    if (isNotFound(err)) return notFound()
    if (err instanceof Error && /needs its module/i.test(err.message)) {
      return NextResponse.json({ error: "Pick a module for that lesson." }, { status: 400 })
    }
    throw err
  }
}

export const DELETE = withAudit(
  { action: FILE_DELETED, category: "admin_write", target: idTarget("study_file") },
  async (request, ctx) => {
    const gate = await studyGate(request)
    if (gate instanceof Response) return gate
    const { id } = await ctx.params
    const file = await getStudyFile(gate.businessId, id)
    if (!file) return notFound()

    const path = await deleteStudyFile(gate.businessId, id)
    // After the row, best-effort: an orphaned object is harmless, a row pointing at nothing is not.
    const bucket = getAdminStorage().bucket()
    if (path) {
      await bucket
        .file(path)
        .delete({ ignoreNotFound: true })
        .catch((err: unknown) => console.error("[study] could not delete storage object", path, err))
    }
    // What reading the file wrote (pages.json, pages/*.webp). Built from the row, never from the request.
    const folder = `study/${file.business_id}/${file.course_id}/${file.id}/`
    await bucket
      .deleteFiles({ prefix: folder })
      .catch((err: unknown) => console.error("[study] could not delete the file's read folder", folder, err))
    return noContent()
  },
)
