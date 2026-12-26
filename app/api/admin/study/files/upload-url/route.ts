// app/api/admin/study/files/upload-url/route.ts — start an upload, or add a Loom link.
//
// Two body shapes, told apart by `kind === "loom"`:
//   file: { course_id, module_id?, lesson_id?, filename, content_type, size_bytes }
//         -> creates the row (status "uploading") and answers with a signed PUT URL, or for a file over 100 MB
//            a resumable session URL (`resumable: true`, sent in pieces by lib/study/video-upload.ts). The row's
//            audit entry is written when the upload is confirmed (PATCH /files/[id]), not here.
//   loom: { course_id, module_id?, lesson_id?, kind: "loom", source_url, title? }
//         -> creates the row already "uploaded" (there is nothing to upload) and audits it. The row is named by the
//            video's title as Loom gives it, else by `title`, else by the link.
import { NextResponse } from "next/server"
import { z } from "zod"
import { recordAudit } from "@/lib/audit/record"
import type { AuditAction } from "@/lib/audit/actions"
import { getStudyCourse, updateStudyCourse } from "@/lib/db/study-courses"
import { createStudyFile, deleteStudyFile } from "@/lib/db/study-files"
import { getAdminStorage } from "@/lib/firebase-admin"
import { classifyStudyFile, STUDY_RESUMABLE_OVER_BYTES, studySizeRefusal } from "@/lib/study/file-kinds"
import { NOT_LOOM_LINK } from "@/lib/study/folder-map"
import { isNotFound, notFound, parseWith, studyGate } from "@/lib/study/route-guard"

const FILE_UPLOADED: AuditAction = "study.file_uploaded"
const UPLOAD_URL_EXPIRY_MS = 15 * 60 * 1000
/** How long Storage keeps a resumable session. */
const SESSION_EXPIRY_SECONDS = 7 * 24 * 60 * 60

function sanitizeFilename(name: string): string {
  return name.replace(/[^a-zA-Z0-9._-]+/g, "_").slice(0, 120)
}

function isLoomUrl(value: string): boolean {
  try {
    const u = new URL(value)
    return (
      u.protocol === "https:" &&
      (u.hostname === "loom.com" || u.hostname === "www.loom.com") &&
      (u.pathname.startsWith("/share/") || u.pathname.startsWith("/embed/"))
    )
  } catch {
    return false
  }
}

/** A slow answer from Loom only costs the video its title, so it is not waited on for long. */
const LOOM_TITLE_MS = 3000

/**
 * The video's title from Loom's public oEmbed answer, or null when Loom does not give one (a private or deleted
 * video, no answer in time). A pasted link has no name of its own, and a saved .webloc's name often ends "_ Loom".
 */
async function loomVideoTitle(sourceUrl: string): Promise<string | null> {
  try {
    const res = await fetch(`https://www.loom.com/v1/oembed?url=${encodeURIComponent(sourceUrl)}`, {
      signal: AbortSignal.timeout(LOOM_TITLE_MS),
    })
    if (!res.ok) return null
    const { title } = (await res.json()) as { title?: unknown }
    return typeof title === "string" && title.trim() ? title.trim().slice(0, 200) : null
  } catch {
    return null
  }
}

// z.guid(), not .uuid(): repo ids like 00000000-0000-0000-0000-000000000001 fail the stricter check.
const placement = {
  course_id: z.guid(),
  module_id: z.guid().optional(),
  lesson_id: z.guid().optional(),
}
/**
 * Nothing is kept for a course until the coach has ticked that he may keep a copy of it. The uploader saves the tick
 * before the first file; this is the check on the server.
 */
const NOT_ALLOWED = `Tick "I'm allowed to keep a copy of this course", then add the files again.`
async function notAllowed(businessId: string, courseId: string) {
  const course = await getStudyCourse(businessId, courseId)
  if (!course) return notFound()
  return course.terms_ok_at ? null : NextResponse.json({ error: NOT_ALLOWED }, { status: 409 })
}

/**
 * A course that gets a file goes to the top of the list, with today as its "Updated". The file has its row by now, so
 * a date that can't be written does not stop it.
 */
async function moveCourseDate(businessId: string, courseId: string) {
  await updateStudyCourse(businessId, courseId, {}).catch((e) =>
    console.error("[study] could not move the date of the course", e),
  )
}

const needsModule = (v: { module_id?: string; lesson_id?: string }) => !v.lesson_id || !!v.module_id
const NEEDS_MODULE = { message: "Pick a module for that lesson.", path: ["lesson_id"] }

const fileSchema = z
  .object({
    ...placement,
    filename: z
      .string()
      .trim()
      .min(1, "That file has no name.")
      .max(255, "That file name is too long. Give the file a shorter name, then add it again."),
    content_type: z.string().trim().min(1).max(200),
    size_bytes: z.number().int().positive("That file is empty."),
  })
  .refine(needsModule, NEEDS_MODULE)

const loomSchema = z
  .object({
    ...placement,
    kind: z.literal("loom"),
    source_url: z.string().trim().max(2000).refine(isLoomUrl, NOT_LOOM_LINK),
    title: z.string().trim().max(200).optional(),
  })
  .refine(needsModule, NEEDS_MODULE)

export async function POST(request: Request) {
  const gate = await studyGate(request)
  if (gate instanceof Response) return gate
  const { businessId } = gate

  const raw = await request.json().catch(() => null)
  const isLoom = !!raw && typeof raw === "object" && (raw as { kind?: unknown }).kind === "loom"

  try {
    if (isLoom) {
      const body = parseWith(loomSchema, raw)
      if (body instanceof Response) return body
      const { course_id, module_id, lesson_id, source_url, title } = body.data
      const refused = await notAllowed(businessId, course_id)
      if (refused) return refused
      const file = await createStudyFile(businessId, {
        course_id,
        module_id,
        lesson_id,
        kind: "loom",
        original_name: (await loomVideoTitle(source_url)) || title || source_url,
        source_url,
        status: "uploaded",
      })
      await moveCourseDate(businessId, course_id)
      await recordAudit({
        action: FILE_UPLOADED,
        category: "admin_write",
        outcome: "success",
        target: { type: "study_file", id: file.id, label: file.original_name },
        metadata: { kind: "loom", course_id },
        request,
      })
      return NextResponse.json({ file }, { status: 201 })
    }

    const body = parseWith(fileSchema, raw)
    if (body instanceof Response) return body
    const { course_id, module_id, lesson_id, filename, content_type, size_bytes } = body.data

    const kind = classifyStudyFile(filename, content_type)
    if (!kind.ok) return NextResponse.json({ error: kind.reason }, { status: 400 })
    const tooBig = studySizeRefusal(kind.kind, size_bytes)
    if (tooBig) return NextResponse.json({ error: tooBig }, { status: 400 })
    const refused = await notAllowed(businessId, course_id)
    if (refused) return refused

    // The id is chosen here because it is part of the path, and the path goes in the same insert.
    const id = crypto.randomUUID()
    const storagePath = `study/${businessId}/${course_id}/${id}-${sanitizeFilename(filename)}`
    const file = await createStudyFile(businessId, {
      id,
      course_id,
      module_id,
      lesson_id,
      kind: kind.kind,
      original_name: filename,
      mime: content_type,
      size_bytes,
      storage_path: storagePath,
    })
    await moveCourseDate(businessId, course_id)

    const object = getAdminStorage().bucket().file(storagePath)
    if (size_bytes > STUDY_RESUMABLE_OVER_BYTES) {
      try {
        // The session answers only to the site it was opened for, and takes exactly this many bytes.
        const [uploadUrl] = await object.createResumableUpload({
          origin: request.headers.get("origin") ?? new URL(request.url).origin,
          metadata: { contentType: content_type, contentLength: size_bytes },
        })
        return NextResponse.json(
          { file, uploadUrl, storagePath, resumable: true, expiresInSeconds: SESSION_EXPIRY_SECONDS },
          { status: 201 },
        )
      } catch (err) {
        // Unlike signing, this asks Storage, so it can fail: leave no row waiting for an upload that never starts.
        await deleteStudyFile(businessId, file.id).catch((e) => console.error("[study] could not remove file", e))
        throw err
      }
    }
    const [uploadUrl] = await object.getSignedUrl({
      version: "v4",
      action: "write",
      expires: Date.now() + UPLOAD_URL_EXPIRY_MS,
      contentType: content_type,
    })
    return NextResponse.json(
      { file, uploadUrl, storagePath, expiresInSeconds: Math.floor(UPLOAD_URL_EXPIRY_MS / 1000) },
      { status: 201 },
    )
  } catch (err) {
    // The DAL's link check: a course, module or lesson that is not in this business (or this course).
    if (isNotFound(err)) return notFound()
    throw err
  }
}
