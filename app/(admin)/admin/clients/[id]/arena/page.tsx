import { notFound } from "next/navigation"
import Link from "next/link"
import { ArrowLeft, Gauge } from "lucide-react"
import { requirePermission } from "@/lib/permissions/guard"
import { canViewClient } from "@/lib/permissions/client-scope"
import { getAthleteProfileData } from "@/lib/profile-share/data"
import { listStandards } from "@/lib/db/performance-standards"
import { resolveAdminTenant } from "@/lib/tenancy/resolve"
import { AthleteProfileCard } from "@/components/admin/arena/AthleteProfileCard"

export const dynamic = "force-dynamic"

/**
 * The Arena card, for the coach and staff who hold `clients`. It used to be the
 * public share page; the public link now serves the test report, and this stays
 * as the coach's own full view (training volume, streaks, badges, program)
 * which is deliberately NOT in the client-facing report.
 *
 * Middleware already gates /admin/*; the checks here are defence in depth so
 * the page cannot be reached if the matcher ever changes.
 */
export default async function AdminClientArenaPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await requirePermission("clients")
  const { id } = await params
  // An unassigned client gets the same 404 as a missing one (see clients/[id]/page.tsx).
  const visible = await canViewClient(
    { id: session.user.id, role: session.user.role, permissions: session.user.permissions ?? {} },
    id,
  )
  if (!visible) notFound()

  const data = await getAthleteProfileData(id)
  if (!data) notFound()
  // The coach's own Trained / Elite standards. A failed read falls back to the built-in ones.
  const standards = await resolveAdminTenant()
    .then((t) => listStandards(t.businessId))
    .catch((err) => {
      console.error("[arena] performance standards read failed:", err)
      return []
    })

  return (
    <>
      <div className="flex items-center justify-between gap-4 px-4 pt-4 print:hidden">
        <Link
          href={`/admin/clients/${id}`}
          className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="size-4" />
          Back to client
        </Link>
        <Link
          href="/admin/settings/performance-standards"
          className="inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground"
        >
          <Gauge className="size-4" />
          Trained &amp; Elite standards
        </Link>
      </div>
      <AthleteProfileCard data={data} standards={standards} />
    </>
  )
}
