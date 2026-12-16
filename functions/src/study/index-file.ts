// functions/src/study/index-file.ts — a read file's pages.json becomes its passages (study_chunks): cut, embedded and
// tagged with body areas. processStudyFile runs it after a reader succeeds; `study-process-local.ts --reindex` runs
// it on files already read, without reading them again.
import type { SupabaseClient } from "@supabase/supabase-js"
import { embedTexts } from "../ai/embeddings.js"
import { chunkStudyPages } from "./chunk.js"
import { StudyReadError } from "./failure-reason.js"
import { savePagesJson, studyBucket, studyFileDir, type StudyPagesJson } from "./output.js"
import type { StudyFileRow } from "./process-file.js"
import { tagBodyAreas } from "./tag-areas.js"

export const NO_PAGES_JSON = "This file's reading is missing. Press Try again to read it again."
export const WRONG_PAGES_JSON = "This file's reading belongs to another file. Press Try again to read it again."

/**
 * openai/text-embedding-3-small at $0.02 per million tokens. embedTexts does not report cost, so it is estimated at
 * 4 characters a token. At this price 1,000 words cost about $0.00003, so the estimate cannot move the total much.
 */
const EMBED_USD_PER_CHAR = 0.02 / 1_000_000 / 4

/** Removes a file's passages. Scoped by business as well as file, like every Study write. */
export async function clearStudyChunks(
  supabase: SupabaseClient,
  { businessId, fileId }: { businessId: string; fileId: string },
): Promise<void> {
  const { error } = await supabase.from("study_chunks").delete().eq("business_id", businessId).eq("file_id", fileId)
  if (error) throw new Error(`[study] could not clear passages of file ${fileId}: ${error.message}`)
}

export async function indexStudyFile(
  supabase: SupabaseClient,
  { businessId, fileId }: { businessId: string; fileId: string },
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
  const embedCost = texts.reduce((sum, t) => sum + t.length, 0) * EMBED_USD_PER_CHAR
  const costUsd = embedCost + tags.costUsd

  // Replace, never add: a re-index leaves exactly the passages of this reading. Tenant and parents come from the
  // row loaded above, never from the caller.
  // ponytail: delete-then-insert is two requests, not one transaction; a failed insert leaves the file with no
  // passages until it is indexed again (the processor then marks it failed). An RPC would make it atomic.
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
      body_areas: tags.areas[i] ?? [],
      embedding: JSON.stringify(vectors[i]),
    }))
    const { error: insertError } = await supabase.from("study_chunks").insert(rows)
    if (insertError) throw new Error(`[study] could not save passages of file ${fileId}: ${insertError.message}`)
  }

  // The index cost sits beside the reading cost (costUsd) in pages.json.
  await savePagesJson(dir, { ...doc, indexCostUsd: costUsd })
  return { passages: passages.length, costUsd }
}
