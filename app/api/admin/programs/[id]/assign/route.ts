import { NextResponse } from "next/server"
import { assignmentSchema } from "@/lib/validators/assignment"
import { assignProgram } from "@/lib/services/assign-program"
import { withAudit } from "@/lib/audit/with-audit"
import { auth } from "@/lib/auth"
import { applyClientScope, resolveClientScope } from "@/lib/permissions/client-scope"

export const POST = withAudit(
  {
    action: "assignment.created",
    category: "admin_write",
    target: async (_req, ctx) => {
      const { id } = (await ctx.params) as { id: string }
      return { type: "program", id }
    },
    metadata: async (_req, res) => {
      try {
        const clone = res.clone()
        const body = (await clone.json()) as { assigned?: number; skipped?: number; errors?: string[] }
        return {
          assigned: body.assigned ?? 0,
          skipped: body.skipped ?? 0,
          error_count: body.errors?.length ?? 0,
        }
      } catch {
        return {}
      }
    },
  },
  async (request, context) => {
    const { params } = context as unknown as { params: Promise<{ id: string }> }
    try {
      const session = await auth()
      if (!session?.user?.id) return NextResponse.json({ error: "Unauthorized" }, { status: 401 })

      const { id } = await params
      const body = await request.json()
      const result = assignmentSchema.safeParse(body)

      if (!result.success) {
        return NextResponse.json(
          { error: "Invalid form data", details: result.error.flatten().fieldErrors },
          { status: 400 },
        )
      }

      const { user_ids, start_date, notes, complimentary } = result.data

      // One out-of-scope id refuses the whole request: never assign the allowed subset silently.
      if (applyClientScope(await resolveClientScope(session.user), user_ids).length !== user_ids.length) {
        return NextResponse.json({ error: "Forbidden" }, { status: 403 })
      }

      let assigned = 0
      let skipped = 0
      const errors: string[] = []

      for (const userId of user_ids) {
        try {
          const { skipped: wasSkipped } = await assignProgram({
            programId: id,
            userId,
            startDate: start_date,
            notes: notes ?? null,
            complimentary,
          })
          if (wasSkipped) skipped++
          else assigned++
        } catch (err) {
          errors.push(`Failed to assign to user ${userId}`)
          console.error(`[assign] Error for user ${userId}:`, err)
        }
      }

      return NextResponse.json({ assigned, skipped, errors }, { status: 201 })
    } catch {
      return NextResponse.json({ error: "Failed to assign program. Please try again." }, { status: 500 })
    }
  },
)
