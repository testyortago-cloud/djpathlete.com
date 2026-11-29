import { NextResponse } from "next/server"
import { z } from "zod"
import { auth } from "@/lib/auth"
import { withAudit } from "@/lib/audit/with-audit"
import { recordAudit } from "@/lib/audit/record"
import { canAccessAdminPath } from "@/lib/permissions/guard"
import { resolveAdminTenantForRequest } from "@/lib/tenancy/resolve"
import { getClients } from "@/lib/db/users"
import { linkAthlete, listLinks } from "@/lib/db/output-sports"
import { listAthletes, type OutputAthlete } from "@/lib/output-sports/api"
import { exactNameMatches } from "@/lib/output-sports/map"
import { outputAccessToken } from "@/lib/output-sports/sync"
import { outputErrorResponse } from "@/lib/output-sports/errors"

/** The caller and their business, or a response explaining why there is none to act on. */
async function actorOr403(request: Request): Promise<{ userId: string; businessId: string } | NextResponse> {
  const session = await auth()
  if (!session?.user?.id || !(await canAccessAdminPath(session.user, request))) {
    return NextResponse.json({ error: "Unauthorized. Admin access required." }, { status: 403 })
  }
  return { userId: session.user.id, businessId: (await resolveAdminTenantForRequest(request)).businessId }
}

const athleteName = (a: OutputAthlete) => a.fullName?.trim() || `${a.firstName ?? ""} ${a.lastName ?? ""}`.trim()

/**
 * Every unlinked Output athlete with exactly one same-named client, worked out fresh from
 * Output and the database. The candidates are getClients(), every business's roster, because
 * `users` has no business_id (G37, see lib/tenancy/platform.ts). This route is owner only.
 */
async function findMatches(businessId: string) {
  const [athletes, clients, links] = await Promise.all([
    outputAccessToken(businessId).then(listAthletes),
    getClients(),
    listLinks(businessId),
  ])
  const { pairs, ambiguous } = exactNameMatches(athletes, clients, {
    athleteIds: new Set(links.map((l) => l.output_athlete_id)),
    clientIds: new Set(links.map((l) => l.client_user_id)),
  })
  return {
    pairs,
    ambiguous,
    athletes: new Map(athletes.map((a) => [a.id, a])),
    clients: new Map(clients.map((c) => [c.id, c])),
  }
}

/** The exact-name pairs to show before linking them. Calls Output, so the page asks on demand. */
export async function GET(request: Request) {
  const actor = await actorOr403(request)
  if (actor instanceof NextResponse) return actor
  try {
    const m = await findMatches(actor.businessId)
    const matches = m.pairs.map(({ athleteId, clientId }) => {
      const client = m.clients.get(clientId)!
      return {
        athleteId,
        athleteName: athleteName(m.athletes.get(athleteId)!),
        clientId,
        clientName: `${client.first_name ?? ""} ${client.last_name ?? ""}`.trim(),
        clientEmail: client.email,
      }
    })
    return NextResponse.json({ matches, ambiguous: m.ambiguous })
  } catch (err) {
    return outputErrorResponse(err)
  }
}

const bodySchema = z.object({
  pairs: z
    .array(z.object({ athleteId: z.string().min(1).max(200), clientId: z.string().uuid() }))
    .min(1)
    .max(500),
})

/**
 * Links the pairs the coach was shown. Each one is checked again against a fresh match, so a
 * stale or forged pair is skipped, never linked. Results are NOT pulled here: a year of history
 * per client can outrun the request, so the hourly job (outputSyncCron) brings them in.
 */
export const POST = withAudit({ action: "output_sports.matches_linked", category: "admin_write" }, async (request) => {
  const actor = await actorOr403(request)
  if (actor instanceof NextResponse) return actor
  const parsed = bodySchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: "Nothing to link." }, { status: 400 })

  let m
  try {
    m = await findMatches(actor.businessId)
  } catch (err) {
    return outputErrorResponse(err)
  }
  const current = new Map(m.pairs.map((p) => [p.athleteId, p.clientId]))
  let linked = 0
  let skipped = 0
  for (const { athleteId, clientId } of parsed.data.pairs) {
    if (current.get(athleteId) !== clientId) {
      skipped++
      continue
    }
    const name = athleteName(m.athletes.get(athleteId)!)
    if ((await linkAthlete(actor.businessId, clientId, { id: athleteId, name }, actor.userId)) === "taken") {
      skipped++
      continue
    }
    linked++
    // Awaited: a bare promise in a route is dropped when the function freezes.
    await recordAudit({
      action: "output_sports.athlete_linked",
      category: "admin_write",
      target: { type: "user", id: clientId },
      metadata: { output_athlete_id: athleteId, via: "link_all_exact_matches" },
      request,
    })
  }
  return NextResponse.json({ linked, skipped })
})
