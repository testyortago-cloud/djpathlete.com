// lib/study/route-guard.ts — the sequence every /api/admin/study handler starts with, written once. Same checks,
// in the same order, as app/api/admin/pipeline/boards/route.ts: session (401), the permission guard given the
// REQUEST so staff are judged on the real path (403), then the tenant (403 when none is reachable).
import { NextResponse } from "next/server"
import type { ZodType } from "zod"
import { listStudyAreas } from "@/lib/db/study-areas"
import { auth } from "@/lib/auth"
import { canAccessAdminPath } from "@/lib/permissions/guard"
import type { PermissionActor } from "@/lib/permissions/registry"
import { NoAccessibleBusinessError, resolveAdminTenantForRequest } from "@/lib/tenancy/resolve"
import type { AuditTarget } from "@/lib/audit/types"
import { isOwnArea, type StudyBodyArea } from "@/lib/study/body-areas"

export interface StudyGate {
  businessId: string
  userId: string
  /** For a route that asks for a second permission. */
  user: PermissionActor
}

/** In another tab, so that what he typed here is still there. */
const SIGNED_OUT = "You are signed out. Sign in again in another tab, then try again here."
const NO_ACCESS = "You don't have access to Study. Ask the owner for it."

export async function studyGate(request: Request): Promise<StudyGate | NextResponse> {
  const session = await auth()
  if (!session?.user) return NextResponse.json({ error: SIGNED_OUT }, { status: 401 })
  if (!(await canAccessAdminPath(session.user, request))) {
    return NextResponse.json({ error: NO_ACCESS }, { status: 403 })
  }
  try {
    const { businessId } = await resolveAdminTenantForRequest(request)
    return { businessId, userId: session.user.id as string, user: session.user }
  } catch (err) {
    if (err instanceof NoAccessibleBusinessError) return NextResponse.json({ error: NO_ACCESS }, { status: 403 })
    throw err
  }
}

export const notFound = () =>
  NextResponse.json({ error: "This is not here any more. Refresh the page." }, { status: 404 })
const CHANGED_SINCE =
  "Something here was changed after you opened this page, so nothing was saved. Look at it as it is now, then make your changes again."
export const changedSince = () => NextResponse.json({ error: CHANGED_SINCE }, { status: 409 })
export const noContent = () => new NextResponse(null, { status: 204 })

export const AREA_GONE = "That body area is not there any more. Refresh the page."
/** The answer when one of these is an own area that he deleted since the page was opened. Null when all are there. */
export async function missingArea(businessId: string, codes: (StudyBodyArea | null)[]): Promise<NextResponse | null> {
  const own = codes.filter((code) => code && isOwnArea(code))
  if (!own.length) return null
  const there = await listStudyAreas(businessId)
  return own.every((code) => there.some((a) => a.code === code))
    ? null
    : NextResponse.json({ error: AREA_GONE }, { status: 404 })
}

/**
 * The DAL answers "this row is not in your business" with an Error, not null: create/link checks say "not found",
 * and the update/rename functions use .single(), which surfaces PGRST116. Both are a 404, never a 500.
 */
export function isNotFound(err: unknown): boolean {
  return err instanceof Error && /not found|PGRST116/i.test(err.message)
}

/** Validates an already-read body; a readable 400 (first issue's message, field named) on failure. */
export function parseWith<T>(schema: ZodType<T>, body: unknown): { data: T } | NextResponse {
  const parsed = schema.safeParse(body)
  if (parsed.success) return { data: parsed.data }
  const issue = parsed.error.issues[0]
  return NextResponse.json(
    { error: issue?.message ?? "Invalid request body.", field: issue?.path.join(".") || undefined },
    { status: 400 },
  )
}

export async function parseBody<T>(request: Request, schema: ZodType<T>): Promise<{ data: T } | NextResponse> {
  return parseWith(schema, await request.json().catch(() => null))
}

/**
 * Audit plumbing for withAudit: a handler tags its response with what it changed, `metadata` reads the tag, and
 * withAudit strips the x-audit-* header before the caller sees it.
 */
export const withChange = (res: NextResponse, change: string) => {
  res.headers.set("x-audit-change", change)
  return res
}
export const changeMetadata = (_request: Request, response: Response) => {
  const change = response.headers.get("x-audit-change")
  return change ? { change } : {}
}

/** Target of an audit row for a route whose `[id]` segment is the row. */
export const idTarget =
  (type: string) =>
  async (_request: Request, ctx: { params: Promise<Record<string, string>> }): Promise<AuditTarget> => ({
    type,
    id: (await ctx.params).id,
  })
