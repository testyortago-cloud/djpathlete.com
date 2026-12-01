import { NextResponse } from "next/server"
import { auth } from "@/lib/auth"
import { getProgramById, updateProgram } from "@/lib/db/programs"
import { getActiveAssignmentsForProgram, updateAssignment } from "@/lib/db/assignments"
import { deleteWeekExercises } from "@/lib/db/program-exercises"
import { deleteWeekAccessForWeek, shiftWeekAccessDown } from "@/lib/db/week-access"
import { canAccessAdminPath } from "@/lib/permissions/guard"
import { hiddenWeeksAfterRemoving } from "@/lib/programs/week-visibility"
import { logBuilderBulkRemoval } from "@/lib/program-exercise-edit-log"

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const session = await auth()
    if (!session?.user?.id || !(await canAccessAdminPath(session.user))) {
      return NextResponse.json({ error: "Unauthorized. Admin access required." }, { status: 403 })
    }

    const { id } = await params
    const { weekNumber } = (await request.json()) as { weekNumber: number }

    const program = await getProgramById(id)
    const currentWeeks = program.duration_weeks ?? 1

    if (currentWeeks <= 1) {
      return NextResponse.json({ error: "Cannot delete the only week in a program." }, { status: 400 })
    }

    if (weekNumber < 1 || weekNumber > currentWeeks) {
      return NextResponse.json({ error: "Invalid week number." }, { status: 400 })
    }

    // Delete exercises and renumber subsequent weeks
    const removed = await deleteWeekExercises(id, weekNumber)
    await logBuilderBulkRemoval(request, { programId: id, source: "delete_week", rows: removed })

    // Decrement duration_weeks. Later weeks were renumbered down, so the hidden ones move with them.
    // (Skipped while hidden_weeks is absent: the column arrives with 00293 in the same deploy.)
    const newDuration = currentWeeks - 1
    const hidden_weeks = program.hidden_weeks ? hiddenWeeksAfterRemoving(program.hidden_weeks, weekNumber) : undefined
    await updateProgram(id, { duration_weeks: newDuration, ...(hidden_weeks ? { hidden_weeks } : {}) })

    // Update all active assignments + clean up week access records
    const activeAssignments = await getActiveAssignmentsForProgram(id)
    await Promise.all(
      activeAssignments.map(async (a) => {
        await updateAssignment(a.id, { total_weeks: newDuration })
        await deleteWeekAccessForWeek(a.id, weekNumber)
        await shiftWeekAccessDown(a.id, weekNumber)
      }),
    )

    return NextResponse.json({ new_total_weeks: newDuration, hidden_weeks: hidden_weeks ?? [] }, { status: 200 })
  } catch {
    return NextResponse.json({ error: "Failed to delete week. Please try again." }, { status: 500 })
  }
}
