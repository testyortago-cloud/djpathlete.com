// app/api/admin/study/ask/route.ts — answers a question from the courses, and keeps it. "Not covered" is an answer too,
// and one asked of all the courses is kept as a gap. A failure is never an answer: it is said, and nothing is kept.
import { NextResponse } from "next/server"
import { embedText } from "@/lib/ai/embeddings"
import type { AuditAction } from "@/lib/audit/actions"
import { withAudit } from "@/lib/audit/with-audit"
import { listStudyAreas } from "@/lib/db/study-areas"
import { listStudyCourses } from "@/lib/db/study-courses"
import { listStudyFileSummaries } from "@/lib/db/study-files"
import { isWaitingToBeRead } from "@/lib/study/course-status"
import { resolveStudySources } from "@/lib/db/study-outputs"
import { recordStudyGap, saveStudyQuestion } from "@/lib/db/study-questions"
import { rateLimit } from "@/lib/shop/rate-limit"
import { ASK_LIMIT_MS, findPassages, pickPassages, writeAnswer } from "@/lib/study/ask"
import { costOfError } from "@/lib/study/ask-model"
import { AI_BALANCE_EMPTY, isPaymentRequired } from "@/lib/study/failure-reason"
import { PART_NOT_CHECKED, toQuestionView } from "@/lib/study/question-view"
import { AREA_GONE, parseBody, studyGate } from "@/lib/study/route-guard"
import { studyAskSchema } from "@/lib/validators/study"

/** ASK_LIMIT_MS, the embedding at its slowest and 20 s to read and save; a test holds them together. */
export const maxDuration = 180

const QUESTION_ASKED: AuditAction = "study.question_asked"
const NOTHING_READ = "None of your files have been read yet. Read a course's files first."
const nothingReadIn = (courses: number) =>
  `None of the files in ${courses > 1 ? "those courses" : "that course"} have been read yet. Read them first, or ask all your courses.`
const COURSE_GONE = "A course you chose is not there any more. Choose another one, or ask all your courses."
const TOO_MANY = "That is a lot of questions at once. Wait 10 minutes, then ask again."
const TOO_SLOW = "This took too long. Press Try again."
const FAILED = "Something went wrong answering this. Press Try again."
const NOT_SAVED = "Your question could not be saved, so it is not in your recent questions."

const MAX_QUESTIONS = 20
const WINDOW_MS = 10 * 60_000

/** What was spent goes on the audit row whatever the answer is, so it travels on a header withAudit takes off. */
const SPENT = "x-audit-question"

/** Only what kind of failure: an error's message can hold the question, or a course's words. */
function logFailure(step: string, err: unknown) {
  const { status, name } = err as { status?: number; name?: string }
  console.error(`[study] a question failed while ${step}: ${status ?? name}`)
}

export const POST = withAudit(
  {
    action: QUESTION_ASKED,
    category: "admin_write",
    metadata: (_request, response) => JSON.parse(response.headers.get(SPENT) ?? "{}"),
  },
  async (request) => {
    const gate = await studyGate(request)
    if (gate instanceof Response) return gate
    const { businessId, userId } = gate
    // ponytail: counts in the memory of one server instance, so with several it lets more through. Count the rows of
    // study_questions if that ever costs real money.
    if (!rateLimit(`study-ask:${userId}`, MAX_QUESTIONS, WINDOW_MS).ok) {
      return NextResponse.json({ error: TOO_MANY }, { status: 429 })
    }
    const body = await parseBody(request, studyAskSchema)
    if (body instanceof Response) return body
    const { question, body_areas, course_ids } = body.data
    const filtered = body_areas.length + course_ids.length > 0
    const [courses, files, areas] = await Promise.all([
      listStudyCourses(businessId),
      listStudyFileSummaries(businessId),
      listStudyAreas(businessId),
    ])
    if (!body_areas.every((code) => areas.some((a) => a.code === code))) {
      return NextResponse.json({ error: AREA_GONE }, { status: 404 })
    }
    if (!course_ids.every((id) => courses.some((c) => c.id === id))) {
      return NextResponse.json({ error: COURSE_GONE }, { status: 404 })
    }
    const askedOf = course_ids.length ? files.filter((f) => course_ids.includes(f.course_id)) : files
    const ready = askedOf.filter((f) => f.status === "ready")
    // Never "not covered": nobody has read them.
    if (!ready.length) {
      const error = files.some((f) => f.status === "ready") ? nothingReadIn(course_ids.length) : NOTHING_READ
      return NextResponse.json({ error }, { status: 409 })
    }

    const respond = (status: number, json: object, counts: { cost_usd: number; [count: string]: number | boolean }) =>
      NextResponse.json(json, { status, headers: { [SPENT]: JSON.stringify({ filtered, ...counts }) } })
    const failure = (err: unknown) => (isPaymentRequired(err) ? AI_BALANCE_EMPTY : FAILED)

    let embedding: number[]
    try {
      embedding = await embedText(question)
    } catch (err) {
      logFailure("searching", err)
      return respond(502, { error: failure(err) }, { cost_usd: 0 })
    }
    const passages = pickPassages(await findPassages(businessId, embedding, body.data, ready))
    // Before anything is paid for, so that an answer is never lost to this.
    const sources = await resolveStudySources(
      businessId,
      passages.map((p) => p.id),
    )

    const signal = AbortSignal.timeout(ASK_LIMIT_MS)
    let written: Awaited<ReturnType<typeof writeAnswer>>
    try {
      written = await writeAnswer(question, passages, signal)
    } catch (err) {
      logFailure(signal.aborted ? "answering, out of time" : "answering", err)
      const counts = { cost_usd: costOfError(err), passages: passages.length }
      return respond(502, { error: signal.aborted ? TOO_SLOW : failure(err) }, counts)
    }

    const { costUsd } = written
    const answer = { ...written.answer, unread_files: askedOf.filter((f) => isWaitingToBeRead(f)).length }
    const asked = { asked_by: userId, question, body_areas, course_ids, answer, cost_usd: costUsd }
    const now = new Date().toISOString()
    const view = toQuestionView({ ...asked, last_asked_at: now, gap_status: null }, courses, sources, areas)
    const problems = view.notChecked ? [PART_NOT_CHECKED] : []
    // The answer may be in a file that is being read now. Any other status can last for ever, so it does not hide a gap.
    const beingRead = askedOf.some((f) => f.status === "processing")
    try {
      if (answer.lines.length || filtered || beingRead) await saveStudyQuestion(businessId, asked)
      else {
        await recordStudyGap(businessId, asked, embedding)
        view.onGapList = true
      }
    } catch (err) {
      logFailure("saving", err)
      problems.push(NOT_SAVED)
    }
    return respond(
      200,
      { answer: view, problem: problems.join(" ") || null },
      {
        cost_usd: costUsd,
        covered: view.covered,
        passages: passages.length,
        lines: answer.lines.length,
        left_out: view.leftOut,
        not_checked: view.notChecked,
      },
    )
  },
)
