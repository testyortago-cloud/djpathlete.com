import { NextResponse } from "next/server"
import { auth } from "@/lib/auth"
import { trainingSessionFormSchema } from "@/lib/validators/training-session"
import { upsert, listByUser } from "@/lib/db/training-sessions"
import { runEvaluation } from "@/lib/coach-intel/run-evaluation"
import { checkGoals } from "@/lib/coach-intel/check-goals"
import { recordAudit } from "@/lib/audit/record"
import { canViewClient } from "@/lib/permissions/client-scope"

export async function GET(req: Request) {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: "unauthorized" }, { status: 401 })
  const url = new URL(req.url)
  const clientUserId =
    session.user.role === "admin" && url.searchParams.get("client_user_id")
      ? url.searchParams.get("client_user_id")!
      : session.user.id
  const sessions = await listByUser(clientUserId)
  return NextResponse.json({ sessions })
}

export async function POST(req: Request) {
  const session = await auth()
  if (!session?.user?.id) return NextResponse.json({ error: "unauthorized" }, { status: 401 })
  const body = await req.json()
  const parsed = trainingSessionFormSchema.safeParse(body)
  if (!parsed.success) {
    return NextResponse.json({ error: "validation", issues: parsed.error.issues }, { status: 400 })
  }
  // Filing for someone else needs the right to open their record. Refuse
  // rather than fall back to the caller's own id, which saved a staff member's
  // session (and ran the evaluation and goal checks) under the staff member.
  let clientUserId = session.user.id
  if (body.client_user_id && body.client_user_id !== session.user.id) {
    const actor = { id: session.user.id, role: session.user.role, permissions: session.user.permissions ?? {} }
    if (!(await canViewClient(actor, body.client_user_id))) {
      return NextResponse.json({ error: "forbidden" }, { status: 403 })
    }
    clientUserId = body.client_user_id as string
  }

  const result = await upsert(clientUserId, parsed.data)

  try {
    await runEvaluation(clientUserId, parsed.data.date)
  } catch (e) {
    console.error("[training-sessions] runEvaluation failed", e)
  }

  try {
    const today = new Date().toISOString().slice(0, 10)
    const from = new Date(Date.now() - 6 * 86_400_000).toISOString().slice(0, 10)
    const sessions = await listByUser(clientUserId, { from, to: today })
    const weeklyLoad = sessions.reduce((a, s) => a + s.session_load, 0)
    await checkGoals(clientUserId, { weeklyLoad })
  } catch (e) {
    console.error("[training-sessions] checkGoals failed", e)
  }

  await recordAudit({
    action: "workout.session_started",
    category: "client_action",
    target: { type: "training_session", id: result.id, label: result.session_type ?? undefined },
    metadata: {
      program_assignment_id: result.program_assignment_id ?? null,
      date: result.date ?? null,
      session_type: result.session_type ?? null,
      rpe: result.rpe ?? null,
      duration_min: result.duration_min ?? null,
    },
    request: req,
  })

  return NextResponse.json({ session: result })
}
