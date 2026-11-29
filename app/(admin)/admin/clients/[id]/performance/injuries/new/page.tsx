import { notFound } from "next/navigation"
import { requirePermission } from "@/lib/permissions/guard"
import { canViewClient } from "@/lib/permissions/client-scope"
import { ReportInjuryForm } from "@/components/client/performance/report-injury-form"

export default async function AdminReportInjuryPage({
  params,
}: {
  params: Promise<{ id: string }>
}) {
  const session = await requirePermission("clients")
  const { id } = await params
  // An unassigned client gets the same 404 as a missing one (see clients/[id]/page.tsx).
  const visible = await canViewClient(
    { id: session.user.id, role: session.user.role, permissions: session.user.permissions ?? {} },
    id,
  )
  if (!visible) notFound()
  return (
    <div className="container max-w-2xl py-8">
      <h1 className="font-heading mb-6 text-2xl font-bold">Report injury</h1>
      <ReportInjuryForm clientUserId={id} />
    </div>
  )
}
