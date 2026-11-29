import { getAssessmentExercises, getPerformanceAssessmentById } from "@/lib/db/performance-assessments"
import { resolveClientScope } from "@/lib/permissions/client-scope"
import type { PermissionActor } from "@/lib/permissions/registry"

/**
 * May this actor act on this performance assessment (and, when given, on this
 * exercise of it)?
 *
 * - The owner may act on any of them, and nothing is loaded for them.
 * - A template (`client_user_id` null) is not client data, so it is open to
 *   anyone the route's own permission gate already let in.
 * - A client's assessment needs that client in the actor's scope.
 * - An exercise id must belong to the assessment in the URL. The exercise and
 *   message routes write by exercise id alone, so without this a teammate could
 *   pair an assessment they can see with an exercise from one they cannot.
 *
 * A missing assessment answers false, so the route refuses it the same way as
 * one it may not see and does not reveal which ids exist.
 */
export async function canActOnAssessment(
  actor: PermissionActor | null | undefined,
  assessmentId: string,
  exerciseId?: string,
): Promise<boolean> {
  const scope = await resolveClientScope(actor)
  if (scope.mode === "all") return true

  const assessment = (await getPerformanceAssessmentById(assessmentId).catch(() => null)) as {
    client_user_id: string | null
  } | null
  if (!assessment) return false
  if (assessment.client_user_id && !scope.clientIds.includes(assessment.client_user_id)) return false
  if (exerciseId === undefined) return true

  const exercises = await getAssessmentExercises(assessmentId)
  return exercises.some((e) => e.id === exerciseId)
}
