// lib/study/print-gate.ts — what every Study print page does first: who may see it, which course, and its write-up.
import { notFound } from "next/navigation"
import { z } from "zod"
import { getStudyCourse } from "@/lib/db/study-courses"
import { getStudyOutput, resolveStudySources, type WriteUpKind } from "@/lib/db/study-outputs"
import { requirePermission } from "@/lib/permissions/guard"
import { citedIds } from "@/lib/study/overview-view"
import { resolveAdminTenant } from "@/lib/tenancy/resolve"

export async function loadForPrint<K extends WriteUpKind>(params: Promise<{ id: string }>, kind: K) {
  await requirePermission("study")
  const { id } = await params
  // A malformed id would reach Postgres as a uuid cast error (a 500); it names no course, so it is a 404.
  if (!z.guid().safeParse(id).success) notFound()
  const { businessId } = await resolveAdminTenant()
  const course = await getStudyCourse(businessId, id)
  if (!course) notFound()
  const output = await getStudyOutput(businessId, id, kind)
  return { course, output, sources: await resolveStudySources(businessId, citedIds(output?.content ?? null)) }
}
