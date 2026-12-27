// lib/db/study-modules.ts — Study course library: modules. Tenant-scoped like study-courses.ts.
import { createServiceRoleClient } from "@/lib/supabase"
import type { StudyModuleCreateInput } from "@/lib/validators/study"

export interface StudyModule {
  id: string
  business_id: string
  course_id: string
  title: string
  position: number
  created_at: string
}

export type StudyModuleSummary = Pick<StudyModule, "id" | "course_id" | "title">

function getClient() {
  return createServiceRoleClient()
}

function fail(op: string, error: { code?: string; message?: string }): never {
  throw new Error(`${op} failed (${error.code}): ${error.message}`)
}

export async function listStudyModules(businessId: string, courseId: string): Promise<StudyModule[]> {
  const { data, error } = await getClient()
    .from("study_modules")
    .select("*")
    .eq("business_id", businessId)
    .eq("course_id", courseId)
    .order("position", { ascending: true })
    .order("id") // arrange_study_files (00313) checks that the page showed them in this order
  if (error) fail("listStudyModules", error)
  return (data ?? []) as StudyModule[]
}

/** Every module of a business, each course's together and in the course's own order. */
export async function listStudyModuleSummaries(businessId: string): Promise<StudyModuleSummary[]> {
  const PAGE = 1000 // PostgREST answers 1000 rows at most
  const out: StudyModuleSummary[] = []
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await getClient()
      .from("study_modules")
      .select("id, course_id, title")
      .eq("business_id", businessId)
      .order("course_id")
      .order("position")
      .order("id")
      .range(from, from + PAGE - 1)
    if (error) fail("listStudyModuleSummaries", error)
    const rows = (data ?? []) as StudyModuleSummary[]
    out.push(...rows)
    if (rows.length < PAGE) return out
  }
}

export async function getStudyModule(businessId: string, id: string): Promise<StudyModule | null> {
  const { data, error } = await getClient()
    .from("study_modules")
    .select("*")
    .eq("business_id", businessId)
    .eq("id", id)
    .maybeSingle()
  if (error) fail("getStudyModule", error)
  return (data as StudyModule | null) ?? null
}

export async function createStudyModule(businessId: string, input: StudyModuleCreateInput): Promise<StudyModule> {
  const db = getClient()
  // The parent must belong to this business: the FK alone would accept another tenant's course id.
  const course = await db
    .from("study_courses")
    .select("id")
    .eq("business_id", businessId)
    .eq("id", input.course_id)
    .maybeSingle()
  if (course.error) fail("createStudyModule", course.error)
  if (!course.data) throw new Error("createStudyModule failed: course not found")

  const last = await db
    .from("study_modules")
    .select("position")
    .eq("business_id", businessId)
    .eq("course_id", input.course_id)
    .order("position", { ascending: false })
    .limit(1)
    .maybeSingle()
  if (last.error) fail("createStudyModule", last.error)
  // ponytail: max + 1 is read-then-write; two simultaneous creates can share a position (reorder repairs it).
  const position = last.data ? (last.data as { position: number }).position + 1 : 0

  const { data, error } = await db
    .from("study_modules")
    .insert({ business_id: businessId, course_id: input.course_id, title: input.title, position })
    .select()
    .single()
  if (error) fail("createStudyModule", error)
  return data as StudyModule
}

export async function renameStudyModule(businessId: string, id: string, title: string): Promise<StudyModule> {
  const { data, error } = await getClient()
    .from("study_modules")
    .update({ title })
    .eq("business_id", businessId)
    .eq("id", id)
    .select()
    .single()
  if (error) fail("renameStudyModule", error)
  return data as StudyModule
}

/** Positions become 0..n-1 in the order given. Ids that are not in this course and business are ignored. */
export async function reorderStudyModules(businessId: string, courseId: string, ids: string[]): Promise<void> {
  const db = getClient()
  const { data, error } = await db
    .from("study_modules")
    .select("id")
    .eq("business_id", businessId)
    .eq("course_id", courseId)
  if (error) fail("reorderStudyModules", error)
  const mine = new Set(((data ?? []) as { id: string }[]).map((r) => r.id))
  const ordered = [...new Set(ids)].filter((id) => mine.has(id))
  const results = await Promise.all(
    ordered.map((id, position) =>
      db
        .from("study_modules")
        .update({ position })
        .eq("business_id", businessId)
        .eq("course_id", courseId)
        .eq("id", id),
    ),
  )
  const failed = results.find((r) => r.error)
  if (failed?.error) fail("reorderStudyModules", failed.error)
}

export async function deleteStudyModule(businessId: string, id: string): Promise<void> {
  const { error } = await getClient().from("study_modules").delete().eq("business_id", businessId).eq("id", id)
  if (error) fail("deleteStudyModule", error)
}
