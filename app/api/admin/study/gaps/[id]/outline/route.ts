// app/api/admin/study/gaps/[id]/outline/route.ts — writes a short outline of a post about a gap, for the blog writer to
// open with, and marks the gap. Makes no post.
import { NextResponse } from "next/server"
import { z } from "zod"
import { embedText } from "@/lib/ai/embeddings"
import { withAudit } from "@/lib/audit/with-audit"
import { listStudyFileSummaries } from "@/lib/db/study-files"
import { getStudyGapQuestion, markStudyGapDrafted } from "@/lib/db/study-questions"
import { canAccessPath } from "@/lib/permissions/registry"
import { rateLimit } from "@/lib/shop/rate-limit"
import { findPassages, pickPassages } from "@/lib/study/ask"
import { costOfError } from "@/lib/study/ask-model"
import { isPaymentRequired } from "@/lib/study/failure-reason"
import { OUTLINE_LIMIT_MS, outlinePrompt, SEARCH_LIMIT_MS, writeOutline } from "@/lib/study/post-outline"
import { idTarget, notFound, studyGate } from "@/lib/study/route-guard"

/** SEARCH_LIMIT_MS, OUTLINE_LIMIT_MS and 5 s to read and save; a test holds them together. */
export const maxDuration = 60

const TOO_MANY = "That is a lot of outlines at once. Wait 10 minutes, then try again."
const TOO_SLOW = "This took too long. Press Draft a post again."
/** Not AI_BALANCE_EMPTY, which names a button that this page does not have. */
const EMPTY = "The AI balance is empty. Top it up, then press Draft a post again."
const FAILED = "Something went wrong writing the outline. Press Draft a post again."

const MAX_OUTLINES = 20
const WINDOW_MS = 10 * 60_000

/** As in the ask route: what was spent goes on the audit row whatever the answer is, on a header withAudit takes off. */
const SPENT = "x-audit-outline"

/** Only what kind of failure: an error's message can hold the question, or a course's words. */
function logFailure(step: string, err: unknown) {
  const { status, name } = err as { status?: number; name?: string }
  console.error(`[study] a post outline failed while ${step}: ${status ?? name}`)
}

async function searchPassages(businessId: string, question: string) {
  const ready = (await listStudyFileSummaries(businessId)).filter((f) => f.status === "ready")
  if (!ready.length) return []
  return pickPassages(await findPassages(businessId, await embedText(question), { question, body_areas: [] }, ready))
}

export const POST = withAudit(
  {
    action: "study.gap_outline_made",
    category: "admin_write",
    target: idTarget("study_gap"),
    metadata: (_request, response) => JSON.parse(response.headers.get(SPENT) ?? "{}"),
  },
  async (request, ctx) => {
    const gate = await studyGate(request)
    if (gate instanceof Response) return gate
    const { businessId, userId, user } = gate
    if (!canAccessPath(user, "/admin/blog/new")) return NextResponse.json({ error: "Forbidden" }, { status: 403 })
    if (!rateLimit(`study-outline:${userId}`, MAX_OUTLINES, WINDOW_MS).ok) {
      return NextResponse.json({ error: TOO_MANY }, { status: 429 })
    }
    const { id } = await ctx.params
    if (!z.guid().safeParse(id).success) return notFound()
    const question = await getStudyGapQuestion(businessId, id)
    if (question === null) return notFound()

    let passages: Awaited<ReturnType<typeof searchPassages>> = []
    const respond = (status: number, json: object, cost_usd: number) =>
      NextResponse.json(json, {
        status,
        headers: { [SPENT]: JSON.stringify({ cost_usd, with_passages: passages.length > 0 }) },
      })
    try {
      const late = new Promise<never>((_, reject) => {
        setTimeout(reject, SEARCH_LIMIT_MS, new DOMException("", "TimeoutError"))
      })
      passages = await Promise.race([searchPassages(businessId, question), late])
    } catch (err) {
      logFailure("searching", err)
      if (isPaymentRequired(err)) return respond(502, { error: EMPTY }, 0)
    }

    const signal = AbortSignal.timeout(OUTLINE_LIMIT_MS)
    let outline: Awaited<ReturnType<typeof writeOutline>>
    try {
      outline = await writeOutline(question, passages, signal)
    } catch (err) {
      logFailure(signal.aborted ? "writing, out of time" : "writing", err)
      const error = signal.aborted ? TOO_SLOW : isPaymentRequired(err) ? EMPTY : FAILED
      return respond(502, { error }, costOfError(err))
    }
    try {
      await markStudyGapDrafted(businessId, id)
    } catch (err) {
      // He still gets what he paid for.
      logFailure("saving that it was started", err)
    }
    return respond(200, { prompt: outlinePrompt(outline) }, outline.costUsd)
  },
)
