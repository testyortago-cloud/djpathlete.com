// app/api/admin/study/areas/route.ts — adds a body area of the coach's own, and puts what he has about it in it. GET says
// what that would cost and spends nothing; POST does it, and only with `confirm: true` and the cost the dialog showed.
import { NextResponse } from "next/server"
import { withAudit } from "@/lib/audit/with-audit"
import type { AuditAction } from "@/lib/audit/actions"
import { addStudyArea, listStudyAreas } from "@/lib/db/study-areas"
import { listStudyTopicPassages } from "@/lib/db/study-chunks"
import { listStudyFileSummaries } from "@/lib/db/study-files"
import { foundAreas } from "@/lib/study/areas"
import { costOfError } from "@/lib/study/ask-model"
import { MAX_AREAS, MAX_OWN_AREAS, type AreaAdded } from "@/lib/study/body-areas"
import { COST_CHANGED, costsMore } from "@/lib/study/estimate"
import { isPaymentRequired } from "@/lib/study/failure-reason"
import { parseBody, studyGate } from "@/lib/study/route-guard"
import { TAG_LIMIT_MS, estimateArea } from "@/lib/study/tag-area"
import { tagOwnAreas } from "@/lib/study/tag-own-areas"
import { titleKey } from "@/lib/study/topics"
import { createServiceRoleClient } from "@/lib/supabase"
import { studyAreaCreateSchema } from "@/lib/validators/study"

/** TAG_LIMIT_MS (lib/study/tag-area.ts), and 30 s to read and save; a test holds them together. */
export const maxDuration = 300

const AREA_ADDED: AuditAction = "study.area_added"
const FULL = `You have ${MAX_OWN_AREAS} areas of your own, which is the most there can be. Delete one first.`
/** One that is being read now could end up without the new area. Reading always ends, unlike an upload. */
const BEING_READ = "Study is reading your files at the moment. Add the area when that is done."
/** Not AI_BALANCE_EMPTY, which names a button that this box does not have. */
const EMPTY = "The AI balance is empty, so the area was not added. Top it up, then try again."
const FAILED = "Your files could not be looked through, so the area was not added. Try again."
const NOT_SAVED = "The area could not be saved, so it was not added. Try again."
const taken = (label: string) =>
  NextResponse.json({ error: `You already have an area called "${label}".` }, { status: 409 })
const refuse = (error: string) => NextResponse.json({ error }, { status: 409 })

async function load(businessId: string) {
  const [areas, files, unsorted] = await Promise.all([
    listStudyAreas(businessId),
    listStudyFileSummaries(businessId),
    listStudyTopicPassages(createServiceRoleClient(), businessId),
  ])
  // In the order of their file: beside its neighbours it is clearer what a short passage is about.
  const passages = unsorted.sort((a, b) => a.file_id.localeCompare(b.file_id) || a.position - b.position)
  const problem = areas.length >= MAX_AREAS ? FULL : files.some((f) => f.status === "processing") ? BEING_READ : null
  return { areas, files, passages, problem, estimate: estimateArea(passages.map((p) => p.text)) }
}

export async function GET(request: Request) {
  const gate = await studyGate(request)
  if (gate instanceof Response) return gate
  const { problem, estimate } = await load(gate.businessId)
  return problem ? refuse(problem) : NextResponse.json({ estimate })
}

/** What was spent goes on the audit row whatever the answer is, so it travels on a header withAudit takes off. */
const SPENT = "x-audit-area"

export const POST = withAudit(
  {
    action: AREA_ADDED,
    category: "admin_write",
    metadata: (_request, response) => JSON.parse(response.headers.get(SPENT) ?? "{}"),
    target: async (_request, _ctx, response) => {
      const { area } = ((await response?.json()) ?? {}) as Partial<AreaAdded>
      return area && { type: "study_area", id: area.code, label: area.label }
    },
  },
  async (request) => {
    const gate = await studyGate(request)
    if (gate instanceof Response) return gate
    const body = await parseBody(request, studyAreaCreateSchema)
    if (body instanceof Response) return body
    const { label, shownUsd } = body.data
    const { areas, files, passages, problem, estimate } = await load(gate.businessId)
    if (problem) return refuse(problem)
    const same = areas.find((a) => titleKey(a.label) === titleKey(label))
    if (same) return taken(same.label)
    if (costsMore(estimate, shownUsd)) {
      return NextResponse.json({ error: COST_CHANGED, estimate }, { status: 409 })
    }

    const spent = (response: NextResponse, counts: { cost_usd: number; [count: string]: number }) => {
      response.headers.set(SPENT, JSON.stringify(counts))
      return response
    }
    let found: Awaited<ReturnType<typeof tagOwnAreas>>
    try {
      const texts = passages.map((p) => p.text)
      found = await tagOwnAreas(texts, [label], AbortSignal.timeout(TAG_LIMIT_MS))
    } catch (err) {
      // Not the message: a provider's can repeat what was sent to it.
      const { status, name } = err as { status?: number; name?: string }
      console.error(`[study] looking for a new body area failed: ${status ?? name}`)
      const error = isPaymentRequired(err) ? EMPTY : FAILED
      return spent(NextResponse.json({ error }, { status: 502 }), { cost_usd: costOfError(err) })
    }
    // All or nothing: an area that missed some passages would say "nothing yet" of what he has.
    if (found.unread) {
      return spent(NextResponse.json({ error: FAILED }, { status: 502 }), { cost_usd: found.costUsd })
    }
    const about = new Set(found.found[0].map((i) => passages[i].id))
    const counts = { cost_usd: found.costUsd, passages: about.size }
    let area: Awaited<ReturnType<typeof addStudyArea>>
    try {
      // Looking takes up to minutes. A file that was read in them was read without the area, and would never be in it.
      const readAt = new Map(files.map((f) => [f.id, f.processed_at]))
      const now = await listStudyFileSummaries(gate.businessId)
      if (now.some((f) => f.status === "processing" || (f.processed_at ?? null) !== (readAt.get(f.id) ?? null))) {
        return spent(refuse(BEING_READ), counts)
      }
      area = await addStudyArea(gate.businessId, label, gate.userId, [...about])
    } catch (err) {
      console.error(`[study] saving a new body area failed: ${(err as Error).message}`)
      return spent(NextResponse.json({ error: NOT_SAVED }, { status: 502 }), counts)
    }
    if (!area) return spent(taken(label), counts)

    // The same rule as its card on the Study page: a passage or two do not make a course about it.
    const courses = [...new Set(passages.map((p) => p.course_id))].filter((course) => {
      const own = passages.filter((p) => p.course_id === course)
      return foundAreas(
        own.map((p) => (about.has(p.id) ? [area.code] : [])),
        [area],
      ).length
    }).length
    return spent(NextResponse.json({ area, courses } satisfies AreaAdded, { status: 201 }), { ...counts, courses })
  },
)
