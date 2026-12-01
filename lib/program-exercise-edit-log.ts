import { auth } from "@/lib/auth"
import { resolveAdminTenantForRequest } from "@/lib/tenancy/resolve"
import {
  getBlockSuggestion,
  logBulkRemoval,
  logExerciseEdit,
  type BulkRemovedRow,
  type ExerciseEditInput,
} from "@/lib/db/program-exercise-edits"
import type { LessonItem } from "@/lib/edit-lessons"

// The program builder's routes log through these. Each is awaited (a bare promise dies with the request on
// Vercel) but never throws: the coach's edit has already been saved, and a failed log must not undo or hide that.

function warn(error: unknown): void {
  console.error("[program-exercise-edits] could not log the change:", error instanceof Error ? error.message : error)
}

/** Logs one exercise put in, taken out or changed. */
export async function logBuilderExerciseEdit(
  request: Request,
  edit: Omit<ExerciseEditInput, "businessId" | "coachId">,
): Promise<void> {
  try {
    const session = await auth()
    if (!session?.user?.id) return
    const { businessId } = await resolveAdminTenantForRequest(request)
    await logExerciseEdit({ ...edit, businessId, coachId: session.user.id })
  } catch (error) {
    warn(error)
  }
}

/** Logs the AI picks that went out with a cleared day or a deleted week. */
export async function logBuilderBulkRemoval(
  request: Request,
  removal: { programId: string; source: "clear_day" | "delete_week"; rows: readonly BulkRemovedRow[] },
): Promise<void> {
  try {
    const session = await auth()
    if (!session?.user?.id) return
    const { businessId } = await resolveAdminTenantForRequest(request)
    await logBulkRemoval({ ...removal, businessId, coachId: session.user.id })
  } catch (error) {
    warn(error)
  }
}

/**
 * After a removal: whether to offer the coach a one-click block (taken out of three or more programs, never put
 * in, not blocked yet). Null on any failure: an offer that cannot be worked out is simply not made.
 */
export async function builderBlockSuggestion(exerciseId: string): Promise<LessonItem | null> {
  try {
    const session = await auth()
    if (!session?.user?.id) return null
    return await getBlockSuggestion(session.user.id, exerciseId)
  } catch (error) {
    console.error(
      "[program-exercise-edits] could not work out a block offer:",
      error instanceof Error ? error.message : error,
    )
    return null
  }
}
