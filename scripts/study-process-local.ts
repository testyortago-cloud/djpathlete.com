// scripts/study-process-local.ts — DEV CLONE ONLY. Reads every Study file left in "processing" (or one, with
// --file <id>) through the SAME core the deployed studyProcessFileTask runs. On the dev clone the process routes
// claim files but never enqueue (the deployed task reads production), so this is how dev files get read.
//
//   npm run study:process-local                 every processing file on the dev clone
//   npm run study:process-local -- --file <id>  one file
//   npm run study:process-local -- --reindex    cut every READY file into passages again from its existing
//                                               pages.json (no re-reading; spends embeddings + Haiku tags only)
//   npm run study:process-local -- --reindex --file <id>
import { config as loadEnv } from "dotenv"
loadEnv({ path: ".env.local", quiet: true })

import { createClient, type SupabaseClient } from "@supabase/supabase-js"
import { readStudyFileAndStartFrames, runFramesStage } from "../functions/src/study/video-frames"
import { indexStudyFile } from "../functions/src/study/index-file"
import { initStudyStorageForScript } from "../functions/src/study/output"

const DEV_HOST = "anjvztjiokcgiyhobknq.supabase.co"

async function main() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? ""
  const host = (() => {
    try {
      return new URL(url).hostname
    } catch {
      return "(no NEXT_PUBLIC_SUPABASE_URL)"
    }
  })()
  if (host !== DEV_HOST) throw new Error(`DEV CLONE ONLY: refusing, .env.local points at ${host}`)
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!key) throw new Error("SUPABASE_SERVICE_ROLE_KEY is not set in .env.local")

  const at = process.argv.indexOf("--file")
  const fileId = at === -1 ? null : process.argv[at + 1]
  if (at !== -1 && !fileId) throw new Error("--file needs a file id")

  // The readers write pages.json and page pictures to the same bucket the uploads went to.
  const serviceAccount = process.env.FIREBASE_SERVICE_ACCOUNT_KEY
  const bucket = process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET
  if (!serviceAccount || !bucket) {
    throw new Error("FIREBASE_SERVICE_ACCOUNT_KEY and NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET must be set in .env.local")
  }
  initStudyStorageForScript(serviceAccount, bucket)

  const db = createClient(url, key)
  if (process.argv.includes("--reindex")) return reindex(db, fileId)
  let query = db.from("study_files").select("id, business_id, original_name").eq("status", "processing")
  if (fileId) query = query.eq("id", fileId)
  const { data, error } = await query
  if (error) throw new Error(`could not list processing files: ${error.message}`)
  const rows = (data ?? []) as { id: string; business_id: string; original_name: string }[]
  console.log(`[study:process-local] ${rows.length} file(s) in processing`)

  const tally: Record<string, number> = {}
  for (const r of rows) {
    // The core is typed against functions/'s own copy of supabase-js; the client is the same at runtime.
    const client = db as unknown as Parameters<typeof runFramesStage>[0]
    // Deployed, a video's pictures are a second task. Here they are taken straight after its transcript.
    const outcome = await readStudyFileAndStartFrames(client, { businessId: r.business_id, fileId: r.id }, async (t) =>
      console.log(`  pictures   ${await runFramesStage(client, t)}`),
    )
    tally[outcome] = (tally[outcome] ?? 0) + 1
    console.log(`  ${outcome.padEnd(10)} ${r.original_name} (${r.id})`)
  }
  console.log("[study:process-local] done", tally)
}

/** Index ready files from the pages.json they already have. A file that fails is reported and left as it is. */
async function reindex(db: SupabaseClient, fileId: string | null) {
  let query = db.from("study_files").select("id, business_id, original_name").eq("status", "ready")
  if (fileId) query = query.eq("id", fileId)
  const { data, error } = await query
  if (error) throw new Error(`could not list ready files: ${error.message}`)
  const rows = (data ?? []) as { id: string; business_id: string; original_name: string }[]
  console.log(`[study:process-local] re-indexing ${rows.length} ready file(s)`)

  const client = db as unknown as Parameters<typeof indexStudyFile>[0]
  let passages = 0
  let costUsd = 0
  let failed = 0
  for (const r of rows) {
    try {
      const out = await indexStudyFile(client, { businessId: r.business_id, fileId: r.id })
      passages += out.passages
      costUsd += out.costUsd
      console.log(
        `  ${String(out.passages).padStart(4)} passage(s)  $${out.costUsd.toFixed(5)}  ${r.original_name} (${r.id})`,
      )
    } catch (err) {
      failed++
      console.error(`  FAILED  ${r.original_name} (${r.id}):`, err instanceof Error ? err.message : err)
    }
  }
  console.log(`[study:process-local] ${passages} passage(s), total cost $${costUsd.toFixed(5)}, ${failed} failed`)
  if (failed) process.exitCode = 1
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err)
  process.exit(1)
})
