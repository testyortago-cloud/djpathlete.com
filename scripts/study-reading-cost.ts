// scripts/study-reading-cost.ts — READ-ONLY. What reading Study's files has cost so far, per file, per course and in
// total. Each reading writes its cost into the file's pages.json in Storage (costUsd, plus indexCostUsd for cutting it
// into passages); nothing in the database records it. This lists the courses and files and reads those figures.
//
//   npm run study:reading-cost                the database and bucket in .env.local (the dev clone)
//   npm run study:reading-cost -- .env.prod   production
//
// It only reads: two selects and one download per file. It prints names and dollar figures, never a key.
import { config as loadEnv } from "dotenv"
import { createClient } from "@supabase/supabase-js"
import { initStudyStorageForScript, studyBucket, studyFileDir } from "../functions/src/study/output"
import { costOfPages, reportLines, totalReadingCost, type CostCourse, type CostFile } from "./lib/study-reading-cost"

const ENV_FILES = [".env.local", ".env.prod"]

async function main() {
  const envFile = process.argv[2] ?? ".env.local"
  if (!ENV_FILES.includes(envFile)) throw new Error(`env file must be one of ${ENV_FILES.join(", ")}, got ${envFile}`)
  loadEnv({ path: envFile, quiet: true, override: true })

  const need = (name: string) => {
    const v = process.env[name]
    if (!v) throw new Error(`${name} is not set in ${envFile}`)
    return v
  }
  const url = need("NEXT_PUBLIC_SUPABASE_URL")
  initStudyStorageForScript(need("FIREBASE_SERVICE_ACCOUNT_KEY"), need("NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET"))
  const db = createClient(url, need("SUPABASE_SERVICE_ROLE_KEY"))
  console.log(`[study:reading-cost] ${envFile} → ${new URL(url).hostname}\n`)

  const courses = await db.from("study_courses").select("id, business_id, title").order("business_id").order("title")
  if (courses.error) throw new Error(`could not list courses: ${courses.error.message}`)
  const files = await db
    .from("study_files")
    .select("id, business_id, course_id, original_name, status")
    .order("created_at")
  if (files.error) throw new Error(`could not list files: ${files.error.message}`)

  const rows = (files.data ?? []) as (CostFile & { business_id: string })[]
  const costs = new Map<string, number | null>()
  for (const f of rows) costs.set(f.id, await readCost(f))

  for (const line of reportLines(totalReadingCost((courses.data ?? []) as CostCourse[], rows, costs))) console.log(line)
}

/** The file's figure, or null when it has never been read (no pages.json yet). Any other Storage error is loud. */
async function readCost(f: { id: string; business_id: string; course_id: string }): Promise<number | null> {
  try {
    const [bytes] = await studyBucket()
      .file(`${studyFileDir(f)}/pages.json`)
      .download()
    return costOfPages(JSON.parse(bytes.toString("utf8")))
  } catch (e) {
    if ((e as { code?: number }).code === 404) return null
    throw new Error(`could not read pages.json of file ${f.id}: ${(e as Error).message}`)
  }
}

main().catch((e) => {
  console.error(`[study:reading-cost] ${(e as Error).message}`)
  process.exit(1)
})
