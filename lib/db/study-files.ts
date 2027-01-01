// lib/db/study-files.ts — Study course library: files (uploads and Loom links). Tenant-scoped like
// study-courses.ts. Storage objects are NOT touched here: deleteStudyFile hands back the path so the route can
// remove the object.
import { byFileName } from "@/lib/study/file-order"
import { createServiceRoleClient } from "@/lib/supabase"
import type { StudyFileKind } from "@/lib/validators/study"

export type StudyFileStatus = "uploading" | "uploaded" | "processing" | "ready" | "unreadable" | "failed"

export interface StudyFile {
  id: string
  business_id: string
  course_id: string
  module_id: string | null
  lesson_id: string | null
  kind: StudyFileKind
  original_name: string
  mime: string | null
  size_bytes: number | null
  storage_path: string | null
  source_url: string | null
  page_count: number | null
  duration_seconds: number | null
  status: StudyFileStatus
  status_reason: string | null
  processed_at: string | null
  /** Set when a read is sent off (the click). A file never started 6 hours after this is reaped. */
  processing_queued_at: string | null
  /** Set by the task when it starts reading, and its token. A read started 40+ minutes ago is reaped. */
  processing_started_at: string | null
  created_at: string
}

export type StudyFileSummary = Pick<
  StudyFile,
  | "id"
  | "course_id"
  | "module_id"
  | "kind"
  | "status"
  | "processed_at"
  | "created_at"
  | "original_name"
  | "size_bytes"
  | "source_url"
>

export interface StudyFileInput {
  /** Chosen by the caller when the id must be known before the insert (it is part of the storage path). */
  id?: string
  /** Defaults to "uploading". A Loom link has nothing to upload, so it starts "uploaded". */
  status?: StudyFileStatus
  course_id: string
  kind: StudyFileKind
  original_name: string
  module_id?: string | null
  lesson_id?: string | null
  mime?: string | null
  size_bytes?: number | null
  storage_path?: string | null
  source_url?: string | null
}

export interface StudyFilePatch {
  status?: StudyFileStatus
  status_reason?: string | null
  size_bytes?: number | null
  page_count?: number | null
  duration_seconds?: number | null
  processed_at?: string | null
  processing_queued_at?: string | null
  processing_started_at?: string | null
  module_id?: string | null
  lesson_id?: string | null
  storage_path?: string | null
}

function getClient() {
  return createServiceRoleClient()
}

function fail(op: string, error: { code?: string; message?: string }): never {
  throw new Error(`${op} failed (${error.code}): ${error.message}`)
}

/** A course's files, by name. */
export async function listStudyFiles(businessId: string, courseId: string): Promise<StudyFile[]> {
  const { data, error } = await getClient()
    .from("study_files")
    .select("*")
    .eq("business_id", businessId)
    .eq("course_id", courseId)
  if (error) fail("listStudyFiles", error)
  return ((data ?? []) as StudyFile[]).sort(byFileName)
}

const PAGE = 1000 // PostgREST's default max_rows: a single read past this is cut short without an error.

/**
 * Every file's course, module, status and when it was read, in this business: for the library's counts and body areas, a
 * topic's cost and whether its page is out of date. And its name, size and link: the upload box says when he has a file
 * already (lib/study/own-files.ts). Read in pages so a failed file past row 1000 cannot vanish and
 * leave its course reading "Ready".
 */
export async function listStudyFileSummaries(businessId: string): Promise<StudyFileSummary[]> {
  const out: StudyFileSummary[] = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await getClient()
      .from("study_files")
      .select("id, course_id, module_id, kind, status, processed_at, created_at, original_name, size_bytes, source_url")
      .eq("business_id", businessId)
      .order("id", { ascending: true })
      .range(from, from + PAGE - 1)
    if (error) fail("listStudyFileSummaries", error)
    const rows = (data ?? []) as StudyFileSummary[]
    out.push(...rows)
    if (rows.length < PAGE) return out
  }
}

export async function getStudyFile(businessId: string, id: string): Promise<StudyFile | null> {
  const { data, error } = await getClient()
    .from("study_files")
    .select("*")
    .eq("business_id", businessId)
    .eq("id", id)
    .maybeSingle()
  if (error) fail("getStudyFile", error)
  return (data as StudyFile | null) ?? null
}

type Db = ReturnType<typeof getClient>

/**
 * A file's module must be in its course and its lesson in its module, all in this business. The database
 * enforces the same with composite foreign keys (migration 00304); this read gives the caller a plain "not found"
 * instead of a 23503.
 */
async function assertLinks(
  db: Db,
  businessId: string,
  op: string,
  courseId: string,
  moduleId: string | null | undefined,
  lessonId: string | null | undefined,
): Promise<void> {
  if (moduleId) {
    const mod = await db
      .from("study_modules")
      .select("id")
      .eq("business_id", businessId)
      .eq("course_id", courseId)
      .eq("id", moduleId)
      .maybeSingle()
    if (mod.error) fail(op, mod.error)
    if (!mod.data) throw new Error(`${op} failed: module not found`)
  }
  if (lessonId) {
    if (!moduleId) throw new Error(`${op} failed: a lesson needs its module`)
    const lesson = await db
      .from("study_lessons")
      .select("id")
      .eq("business_id", businessId)
      .eq("module_id", moduleId)
      .eq("id", lessonId)
      .maybeSingle()
    if (lesson.error) fail(op, lesson.error)
    if (!lesson.data) throw new Error(`${op} failed: lesson not found`)
  }
}

export async function createStudyFile(businessId: string, input: StudyFileInput): Promise<StudyFile> {
  const db = getClient()
  // The course must belong to this business (the database also refuses it; this gives a clean "not found").
  const course = await db
    .from("study_courses")
    .select("id")
    .eq("business_id", businessId)
    .eq("id", input.course_id)
    .maybeSingle()
  if (course.error) fail("createStudyFile", course.error)
  if (!course.data) throw new Error("createStudyFile failed: course not found")
  await assertLinks(db, businessId, "createStudyFile", input.course_id, input.module_id, input.lesson_id)

  const { data, error } = await db
    .from("study_files")
    .insert({ ...input, business_id: businessId, status: input.status ?? "uploading" })
    .select()
    .single()
  if (error) fail("createStudyFile", error)
  return data as StudyFile
}

export async function updateStudyFile(businessId: string, id: string, patch: StudyFilePatch): Promise<StudyFile> {
  const db = getClient()
  if (patch.module_id !== undefined || patch.lesson_id !== undefined) {
    // Judge the module/lesson pair the row will have after the patch, not the patch alone.
    const current = await getStudyFile(businessId, id)
    if (!current) throw new Error("updateStudyFile failed: file not found")
    await assertLinks(
      db,
      businessId,
      "updateStudyFile",
      current.course_id,
      patch.module_id === undefined ? current.module_id : patch.module_id,
      patch.lesson_id === undefined ? current.lesson_id : patch.lesson_id,
    )
  }
  const { data, error } = await db
    .from("study_files")
    .update(patch)
    .eq("business_id", businessId)
    .eq("id", id)
    .select()
    .single()
  if (error) fail("updateStudyFile", error)
  return data as StudyFile
}

/** Deletes the row and returns its storage_path (null for a Loom link or a row that was not there). */
export async function deleteStudyFile(businessId: string, id: string): Promise<string | null> {
  const { data, error } = await getClient()
    .from("study_files")
    .delete()
    .eq("business_id", businessId)
    .eq("id", id)
    .select("storage_path")
    .maybeSingle()
  if (error) fail("deleteStudyFile", error)
  return (data as { storage_path: string | null } | null)?.storage_path ?? null
}

/** Statuses a file can be sent to be read from. */
export const STUDY_READABLE_FROM: StudyFileStatus[] = ["uploaded", "failed", "unreadable"]

/**
 * Moves the given files to "processing" in ONE conditional update and answers the ids it actually moved. The
 * status filter is the claim: two clicks at once cannot both move the same file, so it is read once. A Loom with
 * no transcript is kept out by the callers (processRefusal); the transcript route claims from `ready` too, since a
 * new paste replaces what was read.
 */
export async function claimStudyFilesForProcessing(
  businessId: string,
  ids: string[],
  from: StudyFileStatus[] = STUDY_READABLE_FROM,
): Promise<string[]> {
  if (!ids.length) return []
  const { data, error } = await getClient()
    .from("study_files")
    // processing_started_at goes back to null: the task stamps it when it really starts, and the reset is what
    // stops an older run of this file from writing its result over this one (functions/src/study/process-file.ts).
    .update({
      status: "processing",
      status_reason: null,
      processing_queued_at: new Date().toISOString(),
      processing_started_at: null,
    })
    .eq("business_id", businessId)
    .in("id", ids)
    .in("status", from)
    .select("id")
  if (error) fail("claimStudyFilesForProcessing", error)
  return ((data ?? []) as { id: string }[]).map((r) => r.id)
}
