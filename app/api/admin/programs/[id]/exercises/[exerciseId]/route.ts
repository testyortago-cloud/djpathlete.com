import { NextResponse } from "next/server"
import { programExerciseUpdateSchema } from "@/lib/validators/program-exercise"
import {
  PRESCRIPTION_FIELDS,
  getProgramExerciseForEditLog,
  updateProgramExercise,
  removeExerciseFromProgram,
} from "@/lib/db/program-exercises"
import { builderBlockSuggestion, logBuilderExerciseEdit } from "@/lib/program-exercise-edit-log"
import type { ExerciseEditChanges } from "@/lib/db/program-exercise-edits"
import { auth } from "@/lib/auth"
import { canAccessAdminPath } from "@/lib/permissions/guard"

type Params = { params: Promise<{ id: string; exerciseId: string }> }

export async function PATCH(request: Request, { params }: Params) {
  try {
    // These routes sit under /api/admin, but the proxy only evaluates staff sessions there: an anonymous or
    // client request reaches the handler. Without this check anyone holding a row id could change a program.
    const session = await auth()
    if (!session?.user?.id || !(await canAccessAdminPath(session.user))) {
      return NextResponse.json({ error: "Unauthorized. Admin access required." }, { status: 403 })
    }

    const { exerciseId } = await params
    const body = await request.json()
    const result = programExerciseUpdateSchema.safeParse(body)

    if (!result.success) {
      return NextResponse.json(
        { error: "Invalid form data", details: result.error.flatten().fieldErrors },
        { status: 400 },
      )
    }

    // Only include fields that were actually sent in the request body.
    // The Zod schema transforms convert missing optional fields to null,
    // which would wipe existing data (e.g. sets, reps) on a drag-move
    // that only sends day_of_week + order_index.
    const updates: Record<string, unknown> = {}
    for (const key of Object.keys(result.data)) {
      if (key in body) {
        updates[key] = (result.data as Record<string, unknown>)[key]
      }
    }

    // A drag-move sends no prescription field, so it costs no extra read and is never logged.
    const changesPrescription = PRESCRIPTION_FIELDS.some((field) => field in updates)
    const before = changesPrescription ? await getProgramExerciseForEditLog(exerciseId).catch(() => null) : null

    const updated = await updateProgramExercise(exerciseId, updates)

    // Only a change to an exercise the AI placed says something about the AI.
    if (before && before.slot_role !== null) {
      const changes: ExerciseEditChanges = {}
      for (const field of PRESCRIPTION_FIELDS) {
        // Loose on purpose: the form sends "8" where the row holds 8.
        if (field in updates && String(updates[field] ?? "") !== String(before[field] ?? "")) {
          changes[field] = { from: before[field] ?? null, to: updates[field] ?? null }
        }
      }
      if (Object.keys(changes).length > 0) {
        await logBuilderExerciseEdit(request, {
          programId: before.program_id,
          exerciseId: before.exercise_id,
          action: "changed",
          aiPick: true,
          weekNumber: before.week_number,
          dayOfWeek: before.day_of_week,
          slotRole: before.slot_role,
          changes,
        })
      }
    }
    return NextResponse.json(updated)
  } catch {
    return NextResponse.json({ error: "Failed to update exercise. Please try again." }, { status: 500 })
  }
}

export async function DELETE(request: Request, { params }: Params) {
  try {
    // These routes sit under /api/admin, but the proxy only evaluates staff sessions there: an anonymous or
    // client request reaches the handler. Without this check anyone holding a row id could change a program.
    const session = await auth()
    if (!session?.user?.id || !(await canAccessAdminPath(session.user))) {
      return NextResponse.json({ error: "Unauthorized. Admin access required." }, { status: 403 })
    }

    const { exerciseId } = await params
    const removed = await removeExerciseFromProgram(exerciseId)
    if (removed) {
      await logBuilderExerciseEdit(request, {
        programId: removed.program_id,
        exerciseId: removed.exercise_id,
        action: "removed",
        aiPick: removed.slot_role !== null,
        weekNumber: removed.week_number,
        dayOfWeek: removed.day_of_week,
        slotRole: removed.slot_role,
      })
      // An AI pick the coach has now taken out of three or more programs: the builder offers a one-click block.
      const suggestBlock = removed.slot_role !== null ? await builderBlockSuggestion(removed.exercise_id) : null
      if (suggestBlock) return NextResponse.json({ success: true, suggest_block: suggestBlock })
    }
    return NextResponse.json({ success: true })
  } catch {
    return NextResponse.json({ error: "Failed to remove exercise. Please try again." }, { status: 500 })
  }
}
