// lib/db/study-lessons.ts — Study course library: lessons. Tenant-scoped like study-courses.ts.
import { createServiceRoleClient } from "@/lib/supabase"
import type { StudyLessonCreateInput } from "@/lib/validators/study"

export interface StudyLesson {
  id: string
  business_id: string
  module_id: string
  title: string
  position: number
  created_at: string
}

function getClient() {
  return createServiceRoleClient()
}

function fail(op: string, error: { code?: string; message?: string }): never {
  throw new Error(`${op} failed (${error.code}): ${error.message}`)
}

export async function listStudyLessons(businessId: string, moduleId: string): Promise<StudyLesson[]> {
  const { data, error } = await getClient()
    .from("study_lessons")
    .select("*")
    .eq("business_id", businessId)
    .eq("module_id", moduleId)
    .order("position", { ascending: true })
  if (error) fail("listStudyLessons", error)
  return (data ?? []) as StudyLesson[]
}

/** Every lesson in a course, found through the course's own modules. Ordered by position within each module. */
export async function listStudyLessonsForCourse(businessId: string, courseId: string): Promise<StudyLesson[]> {
  const db = getClient()
  const mods = await db.from("study_modules").select("id").eq("business_id", businessId).eq("course_id", courseId)
  if (mods.error) fail("listStudyLessonsForCourse", mods.error)
  const moduleIds = ((mods.data ?? []) as { id: string }[]).map((m) => m.id)
  if (!moduleIds.length) return []
  const { data, error } = await db
    .from("study_lessons")
    .select("*")
    .eq("business_id", businessId)
    .in("module_id", moduleIds)
    .order("position", { ascending: true })
  if (error) fail("listStudyLessonsForCourse", error)
  return (data ?? []) as StudyLesson[]
}

export async function getStudyLesson(businessId: string, id: string): Promise<StudyLesson | null> {
  const { data, error } = await getClient()
    .from("study_lessons")
    .select("*")
    .eq("business_id", businessId)
    .eq("id", id)
    .maybeSingle()
  if (error) fail("getStudyLesson", error)
  return (data as StudyLesson | null) ?? null
}

export async function createStudyLesson(businessId: string, input: StudyLessonCreateInput): Promise<StudyLesson> {
  const db = getClient()
  // The parent must belong to this business: the FK alone would accept another tenant's module id.
  const mod = await db
    .from("study_modules")
    .select("id")
    .eq("business_id", businessId)
    .eq("id", input.module_id)
    .maybeSingle()
  if (mod.error) fail("createStudyLesson", mod.error)
  if (!mod.data) throw new Error("createStudyLesson failed: module not found")

  const last = await db
    .from("study_lessons")
    .select("position")
    .eq("business_id", businessId)
    .eq("module_id", input.module_id)
    .order("position", { ascending: false })
    .limit(1)
    .maybeSingle()
  if (last.error) fail("createStudyLesson", last.error)
  // ponytail: max + 1 is read-then-write; two simultaneous creates can share a position (reorder repairs it).
  const position = last.data ? (last.data as { position: number }).position + 1 : 0

  const { data, error } = await db
    .from("study_lessons")
    .insert({ business_id: businessId, module_id: input.module_id, title: input.title, position })
    .select()
    .single()
  if (error) fail("createStudyLesson", error)
  return data as StudyLesson
}

export async function renameStudyLesson(businessId: string, id: string, title: string): Promise<StudyLesson> {
  const { data, error } = await getClient()
    .from("study_lessons")
    .update({ title })
    .eq("business_id", businessId)
    .eq("id", id)
    .select()
    .single()
  if (error) fail("renameStudyLesson", error)
  return data as StudyLesson
}

/** Positions become 0..n-1 in the order given. Ids that are not in this module and business are ignored. */
export async function reorderStudyLessons(businessId: string, moduleId: string, ids: string[]): Promise<void> {
  const db = getClient()
  const { data, error } = await db
    .from("study_lessons")
    .select("id")
    .eq("business_id", businessId)
    .eq("module_id", moduleId)
  if (error) fail("reorderStudyLessons", error)
  const mine = new Set(((data ?? []) as { id: string }[]).map((r) => r.id))
  const ordered = [...new Set(ids)].filter((id) => mine.has(id))
  const results = await Promise.all(
    ordered.map((id, position) =>
      db
        .from("study_lessons")
        .update({ position })
        .eq("business_id", businessId)
        .eq("module_id", moduleId)
        .eq("id", id),
    ),
  )
  const failed = results.find((r) => r.error)
  if (failed?.error) fail("reorderStudyLessons", failed.error)
}

export async function deleteStudyLesson(businessId: string, id: string): Promise<void> {
  const { error } = await getClient().from("study_lessons").delete().eq("business_id", businessId).eq("id", id)
  if (error) fail("deleteStudyLesson", error)
}
