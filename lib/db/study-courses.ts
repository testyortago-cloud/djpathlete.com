// lib/db/study-courses.ts — Study course library: courses. Every function takes the business id first and every
// query carries it; the service-role client bypasses RLS, so this predicate is the only tenant wall.
import { createServiceRoleClient } from "@/lib/supabase"
import type { StudyBodyArea } from "@/lib/study/body-areas"
import type { StudyCourseCreateInput, StudyCourseUpdateInput } from "@/lib/validators/study"

export interface StudyCourse {
  id: string
  business_id: string
  title: string
  source: string | null
  notes: string | null
  body_areas: StudyBodyArea[]
  /** Null when it is in none. */
  folder_id: string | null
  terms_ok_at: string | null
  created_by: string | null
  created_at: string
  updated_at: string
}

function getClient() {
  return createServiceRoleClient()
}

// PostgREST resolves with { error } rather than throwing, and the error is a plain object: throw a real Error.
function fail(op: string, error: { code?: string; message?: string }): never {
  throw new Error(`${op} failed (${error.code}): ${error.message}`)
}

export async function listStudyCourses(businessId: string): Promise<StudyCourse[]> {
  const { data, error } = await getClient()
    .from("study_courses")
    .select("*")
    .eq("business_id", businessId)
    .order("updated_at", { ascending: false })
  if (error) fail("listStudyCourses", error)
  return (data ?? []) as StudyCourse[]
}

export async function getStudyCourse(businessId: string, id: string): Promise<StudyCourse | null> {
  const { data, error } = await getClient()
    .from("study_courses")
    .select("*")
    .eq("business_id", businessId)
    .eq("id", id)
    .maybeSingle()
  if (error) fail("getStudyCourse", error)
  return (data as StudyCourse | null) ?? null
}

export async function createStudyCourse(
  businessId: string,
  input: StudyCourseCreateInput,
  createdBy: string | null,
): Promise<StudyCourse> {
  const { data, error } = await getClient()
    .from("study_courses")
    .insert({ ...input, business_id: businessId, created_by: createdBy })
    .select()
    .single()
  if (error) fail("createStudyCourse", error)
  return data as StudyCourse
}

export async function updateStudyCourse(
  businessId: string,
  id: string,
  patch: StudyCourseUpdateInput,
): Promise<StudyCourse> {
  const { terms_ok, ...rest } = patch
  const now = new Date().toISOString()
  const { data, error } = await getClient()
    .from("study_courses")
    .update({
      ...rest,
      ...(terms_ok === undefined ? {} : { terms_ok_at: terms_ok ? now : null }),
      updated_at: now,
    })
    .eq("business_id", businessId)
    .eq("id", id)
    .select()
    .single()
  if (error) fail("updateStudyCourse", error)
  return data as StudyCourse
}

export async function deleteStudyCourse(businessId: string, id: string): Promise<void> {
  const { error } = await getClient().from("study_courses").delete().eq("business_id", businessId).eq("id", id)
  if (error) fail("deleteStudyCourse", error)
}
