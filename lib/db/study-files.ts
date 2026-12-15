// lib/db/study-files.ts — Study course library: files (uploads and Loom links). Tenant-scoped like
// study-courses.ts. Storage objects are NOT touched here: deleteStudyFile hands back the path so the route can
// remove the object.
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
  created_at: string
}

export interface StudyFileInput {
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

export async function listStudyFiles(businessId: string, courseId: string): Promise<StudyFile[]> {
  const { data, error } = await getClient()
    .from("study_files")
    .select("*")
    .eq("business_id", businessId)
    .eq("course_id", courseId)
    .order("created_at", { ascending: true })
  if (error) fail("listStudyFiles", error)
  return (data ?? []) as StudyFile[]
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

export async function createStudyFile(businessId: string, input: StudyFileInput): Promise<StudyFile> {
  const db = getClient()
  // The course must belong to this business: the FK alone would accept another tenant's course id.
  const course = await db
    .from("study_courses")
    .select("id")
    .eq("business_id", businessId)
    .eq("id", input.course_id)
    .maybeSingle()
  if (course.error) fail("createStudyFile", course.error)
  if (!course.data) throw new Error("createStudyFile failed: course not found")

  const { data, error } = await db
    .from("study_files")
    .insert({ ...input, business_id: businessId, status: "uploading" })
    .select()
    .single()
  if (error) fail("createStudyFile", error)
  return data as StudyFile
}

export async function updateStudyFile(businessId: string, id: string, patch: StudyFilePatch): Promise<StudyFile> {
  const { data, error } = await getClient()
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
