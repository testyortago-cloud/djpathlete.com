// app/(admin)/admin/study/search/page.tsx — searching the courses. Never anything of what he looks for in the address
// or the title: the Google tags on every page send both. His words come by lib/study/search-handover.ts.
import Link from "next/link"
import { ArrowLeft } from "lucide-react"
import { requirePermission } from "@/lib/permissions/guard"
import { resolveAdminTenant } from "@/lib/tenancy/resolve"
import { SearchPanel } from "@/components/admin/study/SearchPanel"

export const metadata = { title: "Search | Study | Admin | DJP Athlete" }

export default async function AdminStudySearchPage() {
  await requirePermission("study")
  const { businessId } = await resolveAdminTenant()
  return (
    // Below lg the layout leaves no room under the last row, and the Messages button would lie over it.
    <div className="space-y-6 pb-24 lg:pb-0">
      <header>
        <Link
          href="/admin/study"
          className="inline-flex min-h-11 items-center gap-1.5 text-sm text-muted-foreground hover:text-primary md:min-h-0"
        >
          <ArrowLeft className="size-4" aria-hidden="true" />
          Study
        </Link>
        <h1 className="mt-2 font-heading text-xl font-semibold text-primary sm:text-2xl">Search</h1>
      </header>
      {/* The key: after a switch of business it searches that one, and nothing of the first one stays. */}
      <SearchPanel key={businessId} />
    </div>
  )
}
