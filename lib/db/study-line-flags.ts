// lib/db/study-line-flags.ts — "This reads wrong": the lines of the finished write-ups that he flagged (migration 00314).
// Tenant-scoped like study-courses.ts.
import { createHash } from "node:crypto"
import { createServiceRoleClient } from "@/lib/supabase"
import type { StudyLineFlagInput } from "@/lib/validators/study"

/** The flagged lines of one write-up: each one's text as it is shown, with the note, if there is one. */
export interface WriteUpFlags {
  outputId: string
  lines: Record<string, string | null>
}

function getClient() {
  return createServiceRoleClient()
}

function fail(op: string, error: { code?: string; message?: string }): never {
  throw new Error(`${op} failed (${error.code}): ${error.message}`)
}

/** Also of lines that a write-up made again does not have any more: nothing shows those. Null when there is no write-up. */
export async function getStudyLineFlags(
  businessId: string,
  outputId: string | undefined,
): Promise<WriteUpFlags | null> {
  if (!outputId) return null
  const { data, error } = await getClient()
    .from("study_line_flags")
    .select("line, note")
    .eq("business_id", businessId)
    .eq("output_id", outputId)
  if (error) fail("getStudyLineFlags", error)
  const rows = (data ?? []) as { line: string; note: string | null }[]
  return { outputId, lines: Object.fromEntries(rows.map((r) => [r.line, r.note])) }
}

/** Flags a line, or changes the note of one that is flagged already. */
export async function saveStudyLineFlag(
  businessId: string,
  outputId: string,
  { line, note }: StudyLineFlagInput,
  userId: string | null,
): Promise<void> {
  const { error } = await getClient()
    .from("study_line_flags")
    .upsert(
      { business_id: businessId, output_id: outputId, line, note, created_by: userId },
      { onConflict: "output_id,line_key" },
    )
  if (error) fail("saveStudyLineFlag", error)
}

/** By the key the table makes of a line: the words of a course must not be in an address. */
export async function deleteStudyLineFlag(businessId: string, outputId: string, line: string): Promise<void> {
  const { error } = await getClient()
    .from("study_line_flags")
    .delete()
    .eq("business_id", businessId)
    .eq("output_id", outputId)
    .eq("line_key", createHash("md5").update(line).digest("hex"))
  if (error) fail("deleteStudyLineFlag", error)
}
