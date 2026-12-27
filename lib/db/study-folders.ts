// lib/db/study-folders.ts — Study: the folders that courses are in, and saving a whole arrangement of courses or files at
// once. Tenant-scoped like study-courses.ts. Everything is written by two functions of migration 00313, all of it or nothing.
import { createServiceRoleClient } from "@/lib/supabase"
import type { StudyArrangeInput } from "@/lib/validators/study"

export interface StudyFolder {
  id: string
  title: string
}

function fail(op: string, error: { code?: string; message?: string }): never {
  throw new Error(`${op} failed (${error.code}): ${error.message}`)
}

const byName = new Intl.Collator("en", { numeric: true })

/** By name, with 2 before 10: that is how he puts them in an order of his own. */
export async function listStudyFolders(businessId: string): Promise<StudyFolder[]> {
  const { data, error } = await createServiceRoleClient()
    .from("study_folders")
    .select("id, title")
    .eq("business_id", businessId)
  if (error) fail("listStudyFolders", error)
  return ((data ?? []) as StudyFolder[]).sort((a, b) => byName.compare(a.title, b.title))
}

/** What a page that was opened before the last change gets: see p_was in 00313. */
const CHANGED_SINCE = "PT409"

/**
 * A folder that is not in `groups` is deleted. A course that is not mentioned stays where it is. False, and nothing is
 * saved, when it is not as it `was` any more.
 */
export async function arrangeStudyCourses(
  businessId: string,
  { groups, rest, was }: StudyArrangeInput,
): Promise<boolean> {
  const { error } = await createServiceRoleClient().rpc("arrange_study_courses", {
    p_business_id: businessId,
    p_folders: groups,
    p_rest: rest,
    p_was: was,
  })
  if (error && error.code !== CHANGED_SINCE) fail("arrangeStudyCourses", error)
  return !error
}

/**
 * The same for the files of one course and its modules, in their order. A module that is not in `groups` is deleted only
 * when it is empty, and a file that is in a lesson never moves.
 */
export async function arrangeStudyFiles(
  businessId: string,
  courseId: string,
  { groups, rest, was }: StudyArrangeInput,
): Promise<boolean> {
  const { error } = await createServiceRoleClient().rpc("arrange_study_files", {
    p_business_id: businessId,
    p_course_id: courseId,
    p_modules: groups,
    p_rest: rest,
    p_was: was,
  })
  if (error && error.code !== CHANGED_SINCE) fail("arrangeStudyFiles", error)
  return !error
}
