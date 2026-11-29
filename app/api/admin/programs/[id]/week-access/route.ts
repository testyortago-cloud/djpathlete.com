import { NextResponse } from "next/server"
import { auth } from "@/lib/auth"
import { getActiveAssignmentsForProgram, getAssignmentById } from "@/lib/db/assignments"
import {
  getWeekAccessByAssignment,
  getWeekAccess,
  getWeekAccessById,
  createWeekAccess,
  updateWeekAccess,
} from "@/lib/db/week-access"
import { weekAccessSchema } from "@/lib/validators/week-access"
import { canAccessAdminPath } from "@/lib/permissions/guard"
import { recordAudit } from "@/lib/audit/record"
import { applyClientScope, canViewClient, resolveClientScope } from "@/lib/permissions/client-scope"
import type { PermissionActor } from "@/lib/permissions/registry"

/**
 * The response refusing a change to this assignment, or null to go ahead. The
 * assignment must be on the program in the URL and its client in the actor's
 * scope: a teammate changes weeks only for their assigned clients.
 */
async function refuseAssignment(actor: PermissionActor, programId: string, assignmentId: string) {
  const assignment = await getAssignmentById(assignmentId).catch(() => null)
  if (!assignment || assignment.program_id !== programId) {
    return NextResponse.json({ error: "Assignment not found" }, { status: 404 })
  }
  if (!(await canViewClient(actor, assignment.user_id))) {
    return NextResponse.json({ error: "Forbidden" }, { status: 403 })
  }
  return null
}

/** GET — Fetch all week access records for all active assignments on a program */
export async function GET(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await auth()
    if (!session?.user?.id || !(await canAccessAdminPath(session.user))) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 403 })
    }

    const { id } = await params
    const [all, scope] = await Promise.all([getActiveAssignmentsForProgram(id), resolveClientScope(session.user)])
    const visible = new Set(
      applyClientScope(
        scope,
        all.map((a) => a.user_id),
      ),
    )
    const assignments = all.filter((a) => visible.has(a.user_id))

    const accessByAssignment: Record<string, Awaited<ReturnType<typeof getWeekAccessByAssignment>>> = {}
    await Promise.all(
      assignments.map(async (a) => {
        accessByAssignment[a.id] = await getWeekAccessByAssignment(a.id)
      }),
    )

    return NextResponse.json({ assignments, accessByAssignment })
  } catch {
    return NextResponse.json({ error: "Failed to fetch week access" }, { status: 500 })
  }
}

/** PUT — Update a specific week access record (change type, price) */
export async function PUT(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await auth()
    if (!session?.user?.id || !(await canAccessAdminPath(session.user))) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 403 })
    }

    const body = await request.json()
    const { weekAccessId, ...updates } = body

    if (!weekAccessId) {
      return NextResponse.json({ error: "weekAccessId is required" }, { status: 400 })
    }
    const row = await getWeekAccessById(weekAccessId).catch(() => null)
    if (!row) return NextResponse.json({ error: "Week access record not found" }, { status: 404 })
    const refused = await refuseAssignment(session.user, (await params).id, row.assignment_id)
    if (refused) return refused

    const parsed = weekAccessSchema.safeParse(updates)
    if (!parsed.success) {
      return NextResponse.json({ error: "Invalid data", details: parsed.error.flatten().fieldErrors }, { status: 400 })
    }

    const updateData: Parameters<typeof updateWeekAccess>[1] = {
      access_type: parsed.data.access_type,
      price_cents: parsed.data.price_cents ?? null,
    }

    // If changing to included, auto-clear payment requirement
    if (parsed.data.access_type === "included") {
      updateData.payment_status = "not_required"
      updateData.price_cents = null
    } else if (parsed.data.access_type === "paid") {
      updateData.payment_status = "pending"
    }

    const updated = await updateWeekAccess(weekAccessId, updateData)
    return NextResponse.json(updated)
  } catch {
    return NextResponse.json({ error: "Failed to update week access" }, { status: 500 })
  }
}

/** POST — Grant free access to a specific week for an assignment */
export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await auth()
    if (!session?.user?.id || !(await canAccessAdminPath(session.user))) {
      return NextResponse.json({ error: "Unauthorized" }, { status: 403 })
    }

    const body = await request.json()
    const { assignmentId, weekNumber, action } = body

    if (!assignmentId || !weekNumber) {
      return NextResponse.json({ error: "assignmentId and weekNumber required" }, { status: 400 })
    }
    // Checked below for set_visibility, the only action that reads it.
    const { visibility } = body as { visibility?: "auto" | "shown" | "hidden" }
    if (action === "set_visibility" && visibility !== "auto" && visibility !== "shown" && visibility !== "hidden") {
      return NextResponse.json({ error: "visibility must be auto, shown or hidden" }, { status: 400 })
    }
    // Every action, not only set_visibility: grant_free and mark_paid checked neither the program nor the client.
    const refused = await refuseAssignment(session.user, (await params).id, assignmentId)
    if (refused) return refused

    if (action === "set_visibility") {
      const existing = await getWeekAccess(assignmentId, weekNumber)
      const row = existing
        ? await updateWeekAccess(existing.id, { visibility })
        : await createWeekAccess({
            assignment_id: assignmentId,
            week_number: weekNumber,
            access_type: "included",
            price_cents: null,
            payment_status: "not_required",
            stripe_session_id: null,
            stripe_payment_id: null,
            visibility,
          })
      void recordAudit({
        action: "assignment.week_visibility_changed",
        category: "admin_write",
        target: { type: "assignment", id: assignmentId },
        metadata: { week_number: weekNumber, visibility },
        request,
      })
      return NextResponse.json(row)
    }

    if (action === "grant_free") {
      // Grant coach-free access: keep access_type="paid" and existing price_cents so resync
      // recognises this as a preserved override (paid/not_required) and won't re-lock the week.
      const existing = await import("@/lib/db/week-access").then((m) => m.getWeekAccess(assignmentId, weekNumber))
      if (existing) {
        const updated = await updateWeekAccess(existing.id, {
          access_type: "paid",
          payment_status: "not_required",
          price_cents: existing.price_cents,
        })
        return NextResponse.json(updated)
      } else {
        // No row yet (week was included by default) — create a preserved override
        const created = await createWeekAccess({
          assignment_id: assignmentId,
          week_number: weekNumber,
          access_type: "paid",
          price_cents: null,
          payment_status: "not_required",
          stripe_session_id: null,
          stripe_payment_id: null,
        })
        return NextResponse.json(created, { status: 201 })
      }
    }

    if (action === "mark_paid") {
      // Admin manually marks as paid (e.g., received cash/Venmo)
      const existing = await import("@/lib/db/week-access").then((m) => m.getWeekAccess(assignmentId, weekNumber))
      if (existing) {
        const updated = await updateWeekAccess(existing.id, {
          access_type: "paid",
          payment_status: "paid",
        })
        return NextResponse.json(updated)
      }
      return NextResponse.json({ error: "Week access record not found" }, { status: 404 })
    }

    return NextResponse.json({ error: "Invalid action" }, { status: 400 })
  } catch {
    return NextResponse.json({ error: "Failed to manage week access" }, { status: 500 })
  }
}
