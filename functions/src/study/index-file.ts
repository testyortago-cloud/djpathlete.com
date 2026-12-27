// functions/src/study/index-file.ts — a read file's pages.json becomes its passages (study_chunks): cut, embedded and
// tagged with body areas. processStudyFile runs it after a reader succeeds; `study-process-local.ts --reindex` runs
// it on files already read, without reading them again.
import type { SupabaseClient } from "@supabase/supabase-js"
import { embedTexts } from "../ai/embeddings.js"
import { chunkStudyPages } from "./chunk.js"
import { StudyReadError } from "./failure-reason.js"
import { savePagesJson, studyBucket, studyFileDir, type StudyPagesJson } from "./output.js"
import type { StudyFileRow } from "./process-file.js"
import type { OwnBodyArea } from "./body-areas.js"
import { tagBodyAreas } from "./tag-areas.js"
import { tagOwnAreas } from "./tag-own-areas.js"

export const NO_PAGES_JSON = "This file's reading is missing. Press Try again to read it again."
export const WRONG_PAGES_JSON = "This file's reading belongs to another file. Press Try again to read it again."

/**
 * openai/text-embedding-3-small at $0.02 per million tokens. embedTexts does not report cost, so it is estimated at
 * 4 characters a token. At this price 1,000 words cost about $0.00003, so the estimate cannot move the total much.
 */
const EMBED_USD_PER_CHAR = 0.02 / 1_000_000 / 4

export const NOT_THIS_RUN = "is no longer this run's: it was reset or reaped while reading"

/**
 * Is `token` (process-file.ts stamps it on processing_started_at) still this file's run? A run that outlived its claim
 * must not touch the passages: a newer run may already have read the file and marked it ready.
 * ponytail: a check, then a write: two requests. It narrows the window to milliseconds; an RPC would close it.
 */
async function isThisRun(
  supabase: SupabaseClient,
  { businessId, fileId }: { businessId: string; fileId: string },
  token: string,
): Promise<boolean> {
  const { data, error } = await supabase
    .from("study_files")
    .select("id")
    .eq("business_id", businessId)
    .eq("id", fileId)
    .eq("status", "processing")
    .eq("processing_started_at", token)
    .maybeSingle()
  if (error) throw new Error(`[study] could not check the run of file ${fileId}: ${error.message}`)
  return !!data
}

/**
 * Removes a file's passages. Scoped by business as well as file, like every Study write. With a run's `token`, only
 * while that run is still the file's: otherwise nothing is removed.
 */
export async function clearStudyChunks(
  supabase: SupabaseClient,
  { businessId, fileId }: { businessId: string; fileId: string },
  token?: string,
): Promise<void> {
  if (token && !(await isThisRun(supabase, { businessId, fileId }, token))) {
    console.log(`[study] file ${fileId} ${NOT_THIS_RUN}; its passages are left alone`)
    return
  }
  const { error } = await supabase.from("study_chunks").delete().eq("business_id", businessId).eq("file_id", fileId)
  if (error) throw new Error(`[study] could not clear passages of file ${fileId}: ${error.message}`)
}

/** Not saved without them: a file that missed one of his areas would drop out of its page with nothing to say so. */
async function listOwnAreas(supabase: SupabaseClient, businessId: string): Promise<OwnBodyArea[]> {
  const { data, error } = await supabase.from("study_areas").select("code, label").eq("business_id", businessId)
  if (error) throw new Error(`[study] could not read the body areas of business ${businessId}: ${error.message}`)
  return (data ?? []) as OwnBodyArea[]
}

/** `token`: the run doing this (process-file.ts). None from the re-index script, which runs outside any read. */
export async function indexStudyFile(
  supabase: SupabaseClient,
  { businessId, fileId }: { businessId: string; fileId: string },
  token?: string,
): Promise<{ passages: number; costUsd: number }> {
  const { data, error } = await supabase
    .from("study_files")
    .select("id, business_id, course_id, kind, status, storage_path, source_url, original_name, mime")
    .eq("id", fileId)
    .eq("business_id", businessId)
    .maybeSingle()
  if (error) throw new Error(`[study] could not read file ${fileId}: ${error.message}`)
  const file = data as StudyFileRow | null
  if (!file || file.business_id !== businessId)
    throw new Error(`[study] file ${fileId} not found in business ${businessId}`)

  const dir = studyFileDir(file)
  let doc: StudyPagesJson
  try {
    const [bytes] = await studyBucket().file(`${dir}/pages.json`).download()
    doc = JSON.parse(bytes.toString("utf8")) as StudyPagesJson
  } catch (err) {
    console.error(`[study] could not load pages.json of file ${fileId}`, err)
    throw new StudyReadError(NO_PAGES_JSON)
  }

  // A pages.json written for another file (a bad copy, a mixed-up folder) must never be indexed under this one.
  if (doc.fileId !== file.id) {
    console.error(`[study] pages.json of file ${fileId} names file ${doc.fileId}`)
    throw new StudyReadError(WRONG_PAGES_JSON)
  }

  const passages = chunkStudyPages(doc, file)
  const texts = passages.map((p) => p.text)
  const vectors = texts.length ? await embedTexts(texts) : []
  const tags = texts.length ? await tagBodyAreas(texts) : { areas: [], costUsd: 0 }
  const own = texts.length ? await listOwnAreas(supabase, file.business_id) : []
  const ownTags = own.length
    ? await tagOwnAreas(
        texts,
        own.map((a) => a.label),
      )
    : { found: [], costUsd: 0 }
  const ownAreasOf = (i: number) => own.flatMap(({ code }, n) => (ownTags.found[n].includes(i) ? [code] : []))
  const embedCost = texts.reduce((sum, t) => sum + t.length, 0) * EMBED_USD_PER_CHAR
  const costUsd = embedCost + tags.costUsd + ownTags.costUsd

  // Replace, never add: a re-index leaves exactly the passages of this reading. Tenant and parents come from the
  // row loaded above, never from the caller.
  // ponytail: delete-then-insert is two requests, not one transaction; a failed insert leaves the file with no
  // passages until it is indexed again (the processor then marks it failed). An RPC would make it atomic.
  // Embedding and tagging took a while: a run reset or reaped meanwhile must not replace a newer run's passages.
  if (token && !(await isThisRun(supabase, { businessId: file.business_id, fileId: file.id }, token))) {
    throw new Error(`[study] file ${fileId} ${NOT_THIS_RUN}; its passages are left alone`)
  }
  await clearStudyChunks(supabase, { businessId: file.business_id, fileId: file.id })
  if (passages.length) {
    const rows = passages.map((p, i) => ({
      business_id: file.business_id,
      course_id: file.course_id,
      file_id: file.id,
      position: i,
      text: p.text,
      page_number: p.page_number,
      start_seconds: p.start_seconds,
      end_seconds: p.end_seconds,
      snapshot_path: p.snapshot_path,
      body_areas: [...(tags.areas[i] ?? []), ...ownAreasOf(i)],
      embedding: JSON.stringify(vectors[i]),
    }))
    const { error: insertError } = await supabase.from("study_chunks").insert(rows)
    if (insertError) throw new Error(`[study] could not save passages of file ${fileId}: ${insertError.message}`)
  }

  // The index cost sits beside the reading cost (costUsd) in pages.json.
  await savePagesJson(dir, { ...doc, indexCostUsd: costUsd })
  return { passages: passages.length, costUsd }
}
