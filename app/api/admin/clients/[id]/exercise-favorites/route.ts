import { NextResponse } from "next/server"
import { auth } from "@/lib/auth"
import { adminExerciseFavoriteSchema } from "@/lib/validators/exercise-favorite"
import { addFavorite, removeFavorite } from "@/lib/db/exercise-favorites"
import { recordAudit } from "@/lib/audit/record"
import { canAccessAdminPath } from "@/lib/permissions/guard"
import { canViewClient } from "@/lib/permissions/client-scope"

/**
 * The caller, when they may reach this path AND open this client's record.
 * A staff member with `clients` reaches the path for every client; only their
 * assigned clients pass the second check.
 */
async function requireClientActor(clientUserId: string) {
  const session = await auth()
  const user = session?.user
  if (!user?.id || !(await canAccessAdminPath(user))) return null
  const actor = { id: user.id, role: user.role, permissions: user.permissions ?? {} }
  if (!(await canViewClient(actor, clientUserId))) return null
  return actor
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id: clientUserId } = await params
  const actor = await requireClientActor(clientUserId)
  if (!actor) return NextResponse.json({ error: "Forbidden" }, { status: 403 })

  const parsed = adminExerciseFavoriteSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: "Invalid request" }, { status: 400 })

  try {
    await addFavorite(clientUserId, parsed.data.exerciseId, { createdBy: actor.id, source: "admin" })
  } catch {
    return NextResponse.json({ error: "Could not add favorite" }, { status: 500 })
  }

  recordAudit({
    action: "exercise_favorite.added",
    category: "admin_write",
    target: { type: "user", id: clientUserId },
    metadata: { exercise_id: parsed.data.exerciseId, client_user_id: clientUserId, source: "admin" },
    actor: { id: actor.id, role: actor.role },
    request,
  })
  return NextResponse.json({ ok: true })
}

export async function DELETE(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const { id: clientUserId } = await params
  const actor = await requireClientActor(clientUserId)
  if (!actor) return NextResponse.json({ error: "Forbidden" }, { status: 403 })

  const parsed = adminExerciseFavoriteSchema.safeParse(await request.json().catch(() => null))
  if (!parsed.success) return NextResponse.json({ error: "Invalid request" }, { status: 400 })

  try {
    await removeFavorite(clientUserId, parsed.data.exerciseId)
  } catch {
    return NextResponse.json({ error: "Could not remove favorite" }, { status: 500 })
  }

  recordAudit({
    action: "exercise_favorite.removed",
    category: "admin_write",
    target: { type: "user", id: clientUserId },
    metadata: { exercise_id: parsed.data.exerciseId, client_user_id: clientUserId, source: "admin" },
    actor: { id: actor.id, role: actor.role },
    request,
  })
  return NextResponse.json({ ok: true })
}
