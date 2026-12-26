// app/api/admin/study/search/route.ts — finds his words in the courses, and gives the places they are at. Keeps nothing:
// not his words, and no audit row, because a search changes nothing. His words are in no log either.
import { NextResponse } from "next/server"
import { embedText } from "@/lib/ai/embeddings"
import { listStudyCourses } from "@/lib/db/study-courses"
import { listStudyFileSummaries } from "@/lib/db/study-files"
import { isWaitingToBeRead } from "@/lib/study/course-status"
import { resolveStudySources } from "@/lib/db/study-outputs"
import { rateLimit } from "@/lib/shop/rate-limit"
import { findPassages } from "@/lib/study/ask"
import { AI_BALANCE_EMPTY, isPaymentRequired } from "@/lib/study/failure-reason"
import { parseBody, studyGate } from "@/lib/study/route-guard"
import { pickResults, toCourseResults, withBothForms, type SearchAnswer } from "@/lib/study/search"
import { studySearchSchema } from "@/lib/validators/study"

/** The embedding at its slowest, and 15 s to search; a test holds them together. */
export const maxDuration = 60

const NOTHING_READ = "None of your files have been read yet. Read a course's files first."
const TOO_MANY = "That is a lot of searches at once. Wait 10 minutes, then search again."
const FAILED = "Something went wrong searching your courses. Press Try again."

const MAX_SEARCHES = 100
const WINDOW_MS = 10 * 60_000

export async function POST(request: Request) {
  const gate = await studyGate(request)
  if (gate instanceof Response) return gate
  const { businessId, userId } = gate
  // ponytail: in the memory of one server instance, like the limit of the ask route.
  if (!rateLimit(`study-search:${userId}`, MAX_SEARCHES, WINDOW_MS).ok) {
    return NextResponse.json({ error: TOO_MANY }, { status: 429 })
  }
  const body = await parseBody(request, studySearchSchema)
  if (body instanceof Response) return body
  const { words } = body.data
  try {
    const [courses, files] = await Promise.all([listStudyCourses(businessId), listStudyFileSummaries(businessId)])
    const ready = files.filter((f) => f.status === "ready")
    if (!ready.length) return NextResponse.json({ error: NOTHING_READ }, { status: 409 })

    const embedding = await embedText(words)
    const found = await findPassages(businessId, embedding, { question: withBothForms(words), body_areas: [] }, ready)
    const picked = pickResults(found, words)
    const sources = await resolveStudySources(
      businessId,
      picked.flat().map((p) => p.id),
    )
    return NextResponse.json({
      courses: toCourseResults(picked, courses, sources, words),
      unreadFiles: files.filter((f) => isWaitingToBeRead(f)).length,
    } satisfies SearchAnswer)
  } catch (err) {
    // Only what kind of failure: an error's message can hold his words.
    const { status, name } = err as { status?: number; name?: string }
    console.error(`[study] a search failed: ${status ?? name}`)
    return NextResponse.json({ error: isPaymentRequired(err) ? AI_BALANCE_EMPTY : FAILED }, { status: 502 })
  }
}
