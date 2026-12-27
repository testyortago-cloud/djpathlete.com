// lib/db/study-areas.ts — Study: the body areas of a business, the eight fixed ones and the coach's own. Tenant-scoped like
// study-courses.ts. Adding and deleting go through functions of migration 00312, which change the passages with them.
import { createServiceRoleClient } from "@/lib/supabase"
import { STUDY_BODY_AREAS, type BodyArea, type StudyBodyArea } from "@/lib/study/body-areas"

function fail(op: string, error: { code?: string; message?: string }): never {
  throw new Error(`${op} failed (${error.code}): ${error.message}`)
}

/** Every area the business has, in the order they are shown: the eight, then its own by name. */
export async function listStudyAreas(businessId: string): Promise<BodyArea[]> {
  const { data, error } = await createServiceRoleClient()
    .from("study_areas")
    .select("code, label")
    .eq("business_id", businessId)
    .order("label")
  if (error) fail("listStudyAreas", error)
  return [...STUDY_BODY_AREAS, ...((data ?? []) as BodyArea[])]
}

/** Adds an area and puts these passages in it. Null when the business has one of that name. */
export async function addStudyArea(
  businessId: string,
  label: string,
  createdBy: string,
  passageIds: string[],
): Promise<BodyArea | null> {
  const { data, error } = await createServiceRoleClient().rpc("add_study_area", {
    p_business_id: businessId,
    p_label: label,
    p_created_by: createdBy,
    p_chunk_ids: passageIds,
  })
  if (error?.code === "23505") return null
  if (error) fail("addStudyArea", error)
  return { code: data as StudyBodyArea, label }
}

/** Takes the area off his courses, passages and topics. False when it had gone already. */
export async function deleteStudyArea(businessId: string, code: StudyBodyArea): Promise<boolean> {
  const { data, error } = await createServiceRoleClient().rpc("delete_study_area", {
    p_business_id: businessId,
    p_code: code,
  })
  if (error) fail("deleteStudyArea", error)
  return data === true
}
