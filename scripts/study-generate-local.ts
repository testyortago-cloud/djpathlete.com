// scripts/study-generate-local.ts — DEV CLONE ONLY. Writes a course's overview through the SAME core the deployed
// studyGenerateTask runs. On the dev clone the generate route starts a run but never enqueues it (the deployed task
// reads production), so this is how a dev overview gets written.
//
//   npm run study:generate-local -- --course <id>           prints the cost and stops. Spends and writes nothing.
//   npm run study:generate-local -- --course <id> --spend   SPENDS AI CREDIT: writes the run the course page
//                                                           started, or starts one (carrying on a failed one)
import { config as loadEnv } from "dotenv"
loadEnv({ path: ".env.local", quiet: true })

import { createClient } from "@supabase/supabase-js"
import { generateOverview } from "../functions/src/study/generate-overview"
import { claimStudyOutput, getStudyOutput } from "../lib/db/study-outputs"
import { estimateOverview, loadOverviewPlan } from "../lib/study/overview-plan"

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

  const at = process.argv.indexOf("--course")
  const courseId = at === -1 ? undefined : process.argv[at + 1]
  if (!courseId) throw new Error("--course needs a course id")

  const db = createClient(url, key)
  const { data, error } = await db.from("study_courses").select("title, business_id").eq("id", courseId).maybeSingle()
  if (error) throw new Error(`could not read the course: ${error.message}`)
  if (!data) throw new Error(`no course ${courseId}`)
  const { title, business_id: businessId } = data as { title: string; business_id: string }

  const { parts, unreadFiles } = await loadOverviewPlan(businessId, courseId)
  const before = await getStudyOutput(businessId, courseId, "overview")
  // A failed run with something saved is carried on; a queued one cleared or kept its draft when it was started.
  const draft = before?.status === "failed" || before?.status === "queued" ? before.draft : null
  const { usd, label } = estimateOverview(parts, draft)
  console.log(`[study:generate-local] ${title}`)
  console.log(
    `  ${parts.length} module(s), ${parts.reduce((n, p) => n + p.words, 0)} words, ${unreadFiles} unread file(s)`,
  )
  console.log(`  estimated cost: ${label} ($${usd.toFixed(4)})`)
  if (!parts.length) throw new Error("none of this course's files have been read yet")
  if (!process.argv.includes("--spend")) {
    console.log("  nothing written and nothing spent. Add --spend to write it.")
    return
  }

  const run =
    before?.status === "queued"
      ? { id: before.id, runToken: before.run_token }
      : await claimStudyOutput(businessId, {
          courseId,
          kind: "overview",
          mode: draft ? "resume" : "new",
          userId: null,
        })
  if (!run) throw new Error("an overview of this course is already being written")
  // The core is typed against functions/'s own copy of supabase-js; the client is the same at runtime.
  const client = db as unknown as Parameters<typeof generateOverview>[0]
  const outcome = await generateOverview(client, { businessId, outputId: run.id, runToken: run.runToken })
  const after = await getStudyOutput(businessId, courseId, "overview")
  console.log(`  ${outcome}${after?.error ? `: ${after.error}` : ""}`)
  console.log(`  cost $${Number(after?.cost_usd ?? 0).toFixed(5)}, ${after?.dropped_lines ?? 0} line(s) left out`)
  if (outcome !== "ready") process.exitCode = 1
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err)
  process.exit(1)
})
