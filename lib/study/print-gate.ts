// lib/study/print-gate.ts — what every Study print page does first: who may see it, which course, and its write-up.
import { cache } from "react"
import { notFound } from "next/navigation"
import { z } from "zod"
import { getStudyCourse } from "@/lib/db/study-courses"
import { getStudyOutput, resolveStudySources, type WriteUpKind } from "@/lib/db/study-outputs"
import { requirePermission } from "@/lib/permissions/guard"
import { citedIds } from "@/lib/study/overview-view"
import { resolveAdminTenant } from "@/lib/tenancy/resolve"

/** Once for each request, though the page and its title both ask. */
const courseToPrint = cache(async (id: string) => {
  await requirePermission("study")
  // A malformed id would reach Postgres as a uuid cast error (a 500); it names no course, so it is a 404.
  if (!z.guid().safeParse(id).success) notFound()
  const { businessId } = await resolveAdminTenant()
  const course = await getStudyCourse(businessId, id)
  if (!course) notFound()
  return { businessId, course }
})

type Params = Promise<{ id: string }>

export async function loadForPrint<K extends WriteUpKind>(params: Params, kind: K) {
  const { businessId, course } = await courseToPrint((await params).id)
  const output = await getStudyOutput(businessId, course.id, kind)
  return { course, output, sources: await resolveStudySources(businessId, citedIds(output?.content ?? null)) }
}

/** The page's title, which browsers offer as the PDF's file name. */
export async function printTitle(params: Params, what: string) {
  const { course } = await courseToPrint((await params).id)
  return { title: { absolute: `${course.title} - ${what}` } }
}
