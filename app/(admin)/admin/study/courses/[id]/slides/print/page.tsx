// The Slides tab on paper, one slide per landscape page: "Save as PDF" opens it in a new tab.
import Link from "next/link"
import { notFound } from "next/navigation"
import { z } from "zod"
import { requirePermission } from "@/lib/permissions/guard"
import { resolveAdminTenant } from "@/lib/tenancy/resolve"
import { getStudyCourse } from "@/lib/db/study-courses"
import { getStudyOutput, resolveStudySources } from "@/lib/db/study-outputs"
import { PrintSlides } from "@/components/admin/study/PrintSlides"
import { citedIds, toOverviewView } from "@/lib/study/overview-view"
import { toSlideDeck } from "@/lib/study/slide-deck"

export const metadata = { title: "Slides | Study | Admin | DJP Athlete" }

export default async function AdminStudySlidesPrintPage({ params }: { params: Promise<{ id: string }> }) {
  await requirePermission("study")
  const { id } = await params
  // A malformed id would reach Postgres as a uuid cast error (a 500); it names no course, so it is a 404.
  if (!z.guid().safeParse(id).success) notFound()
  const { businessId } = await resolveAdminTenant()
  const course = await getStudyCourse(businessId, id)
  if (!course) notFound()
  const output = await getStudyOutput(businessId, id, "overview")
  const finished =
    output && toOverviewView(output, await resolveStudySources(businessId, citedIds(output.content))).finished
  const slides = finished ? toSlideDeck(finished) : []

  if (!slides.length) {
    return (
      <p>
        {finished
          ? "The overview has no points from your modules, so there are no slides."
          : "Make the overview first. The slides are made from it."}{" "}
        <Link href={`/admin/study/courses/${id}`} className="underline underline-offset-2 hover:text-primary">
          Back to the course
        </Link>
      </p>
    )
  }
  return <PrintSlides slides={slides} />
}
