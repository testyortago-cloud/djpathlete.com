// scripts/study-generate-local.ts — DEV CLONE ONLY. Writes a course's overview, report or audio through the SAME core the deployed
// studyGenerateTask runs. On the dev clone the generate route starts a run but never enqueues it (the deployed task
// reads production), so this is how one gets written on dev.
//
//   npm run study:generate-local -- --course <id>           prints the cost and stops. Spends and writes nothing.
//   npm run study:generate-local -- --course <id> --spend   SPENDS AI CREDIT: writes the run the course page
//                                                           started, or starts one (carrying on a failed one)
//   Add --kind report or --kind audio for those. Without it, the overview.
// The audio's files go in the same bucket as the course's own files, which dev shares with production: only under
// study/<business>/<course>/audio/ of the course named here.
import { config as loadEnv } from "dotenv"
loadEnv({ path: ".env.local", quiet: true })

import { generateWriteUp } from "../functions/src/study/generate-write-up"
import { initStudyStorageForScript } from "../functions/src/study/output"
import { claimStudyOutput, getStudyOutput } from "../lib/db/study-outputs"
import { REPORT_FIRST } from "../lib/study/audio-view"
import { loadWriteUpPlan } from "../lib/study/report-plan"
import { studyGenerateQuerySchema } from "../lib/validators/study"
import { devCloneDb } from "./lib/study-dev-clone"

async function main() {
  const db = devCloneDb()
  const option = (name: string) => {
    const at = process.argv.indexOf(name)
    return at === -1 ? undefined : process.argv[at + 1]
  }
  const courseId = option("--course")
  if (!courseId) throw new Error("--course needs a course id")
  const { kind } = studyGenerateQuerySchema.parse({
    kind: process.argv.includes("--kind") ? option("--kind") : "overview",
  })

  const { data, error } = await db.from("study_courses").select("title, business_id").eq("id", courseId).maybeSingle()
  if (error) throw new Error(`could not read the course: ${error.message}`)
  if (!data) throw new Error(`no course ${courseId}`)
  const { title, business_id: businessId } = data as { title: string; business_id: string }

  const { parts, unreadFiles, estimate } = await loadWriteUpPlan(kind, businessId, courseId)
  const before = await getStudyOutput(businessId, courseId, kind)
  // A failed run with something saved is carried on; a queued one cleared or kept its draft when it was started.
  const draft = before?.status === "failed" || before?.status === "queued" ? before.draft : null
  const { usd, label } = estimate(draft)
  console.log(`[study:generate-local] ${title}: ${kind}`)
  console.log(
    `  ${parts.length} ${kind === "overview" ? "module" : "chapter"}(s), ${parts.reduce((n, p) => n + p.words, 0)} words, ${unreadFiles} unread file(s)`,
  )
  console.log(`  estimated cost: ${label} ($${usd.toFixed(4)})`)
  if (!parts.length) throw new Error(kind === "audio" ? REPORT_FIRST : "none of this course's files have been read yet")
  if (!process.argv.includes("--spend")) {
    console.log("  nothing written and nothing spent. Add --spend to write it.")
    return
  }

  if (kind === "audio") {
    const serviceAccount = process.env.FIREBASE_SERVICE_ACCOUNT_KEY
    const bucket = process.env.NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET
    if (!serviceAccount || !bucket) {
      throw new Error("FIREBASE_SERVICE_ACCOUNT_KEY and NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET must be set in .env.local")
    }
    initStudyStorageForScript(serviceAccount, bucket)
  }

  const run =
    before?.status === "queued"
      ? { id: before.id, runToken: before.run_token }
      : await claimStudyOutput(businessId, {
          courseId,
          kind,
          mode: draft ? "resume" : "new",
          userId: null,
        })
  if (!run) throw new Error(`the ${kind} of this course is already being written`)
  // The core is typed against functions/'s own copy of supabase-js; the client is the same at runtime.
  const client = db as unknown as Parameters<typeof generateWriteUp>[0]
  const outcome = await generateWriteUp(client, { businessId, outputId: run.id, runToken: run.runToken })
  const after = await getStudyOutput(businessId, courseId, kind)
  console.log(`  ${outcome}${after?.error ? `: ${after.error}` : ""}`)
  console.log(`  cost $${Number(after?.cost_usd ?? 0).toFixed(5)}, ${after?.dropped_lines ?? 0} line(s) left out`)
  if (outcome !== "ready") process.exitCode = 1
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err)
  process.exit(1)
})
