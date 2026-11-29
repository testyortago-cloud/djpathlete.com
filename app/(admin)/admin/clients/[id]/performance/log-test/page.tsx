import { notFound } from "next/navigation"
import { requirePermission } from "@/lib/permissions/guard"
import { canViewClient } from "@/lib/permissions/client-scope"
import { Button } from "@/components/ui/button"
import { LogTestDialog } from "@/components/client/performance/log-test-dialog"

export default async function AdminLogTestPage({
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
    <div className="container max-w-xl py-8">
      <h1 className="font-heading mb-6 text-2xl font-bold">Log test for client</h1>
      <LogTestDialog clientUserId={id} trigger={<Button>Open log dialog</Button>} />
    </div>
  )
}
