import { NextResponse } from "next/server"
import { auth } from "@/lib/auth"
import { acknowledge, dismiss, getFlagClientId } from "@/lib/db/risk-flags"
import { canViewClient } from "@/lib/permissions/client-scope"
import type { PermissionActor } from "@/lib/permissions/registry"

/** Is this flag on a client the actor may open? The owner sees every client. */
async function flagIsInScope(actor: PermissionActor & { id: string }, flagId: string): Promise<boolean> {
  const clientId = await getFlagClientId(flagId)
  return clientId !== null && (await canViewClient(actor, clientId))
}

export async function PATCH(req: Request, { params }: { params: Promise<{ id: string }> }) {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: "unauthorized" }, { status: 401 })
  const { id } = await params
  const actor = { id: session.user.id, role: session.user.role, permissions: session.user.permissions ?? {} }
  if (!(await flagIsInScope(actor, id))) {
    return NextResponse.json({ error: "forbidden" }, { status: 403 })
  }
  const body = await req.json()
  if (body.action === "acknowledge") {
    const flag = await acknowledge(id, session.user.id)
    return NextResponse.json({ flag })
  }
  if (body.action === "dismiss") {
    const flag = await dismiss(id, session.user.id)
    return NextResponse.json({ flag })
  }
  return NextResponse.json({ error: "bad_action" }, { status: 400 })
}
