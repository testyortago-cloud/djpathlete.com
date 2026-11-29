import { NextResponse } from "next/server"
import { auth } from "@/lib/auth"
import { injuryFormSchema } from "@/lib/validators/injury"
import { create, listByUser } from "@/lib/db/injuries"
import { withAudit } from "@/lib/audit/with-audit"
import { canViewClient } from "@/lib/permissions/client-scope"

export async function GET(req: Request) {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: "unauthorized" }, { status: 401 })
  const url = new URL(req.url)
  const clientUserId =
    session.user.role === "admin" && url.searchParams.get("client_user_id")
      ? url.searchParams.get("client_user_id")!
      : session.user.id
  const injuries = await listByUser(clientUserId)
  return NextResponse.json({ injuries })
}

export const POST = withAudit(
  { action: "injury.reported", category: "client_action" },
  async (req: Request) => {
    const session = await auth()
    if (!session?.user?.id) return NextResponse.json({ error: "unauthorized" }, { status: 401 })
    const body = await req.json()
    const parsed = injuryFormSchema.safeParse(body)
    if (!parsed.success) {
      return NextResponse.json({ error: "validation", issues: parsed.error.issues }, { status: 400 })
    }
    // Filing for someone else needs the right to open their record. Refuse
    // rather than fall back to the caller's own id, which saved a staff
    // member's entry under the staff member with a 200.
    let clientUserId = session.user.id
    if (body.client_user_id && body.client_user_id !== session.user.id) {
      const actor = { id: session.user.id, role: session.user.role, permissions: session.user.permissions ?? {} }
      if (!(await canViewClient(actor, body.client_user_id))) {
        return NextResponse.json({ error: "forbidden" }, { status: 403 })
      }
      clientUserId = body.client_user_id as string
    }
    const injury = await create(clientUserId, parsed.data)
    return NextResponse.json({ injury })
  },
)
