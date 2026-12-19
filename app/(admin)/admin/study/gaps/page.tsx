// app/(admin)/admin/study/gaps/page.tsx — the questions the courses do not answer, as a list to study next.
import { requirePermission } from "@/lib/permissions/guard"
import { canAccessPath } from "@/lib/permissions/registry"
import { resolveAdminTenant } from "@/lib/tenancy/resolve"
import { listStudyGaps } from "@/lib/db/study-questions"
import { GapsPanel } from "@/components/admin/study/GapsPanel"
import { StudySwitch } from "@/components/admin/study/StudySwitch"
import { toGapView } from "@/lib/study/question-view"

export const metadata = { title: "Gaps | Study | Admin | DJP Athlete" }

export default async function AdminStudyGapsPage() {
  const { user } = await requirePermission("study")
  const { businessId } = await resolveAdminTenant()
  const gaps = await listStudyGaps(businessId)
  return (
    // Below lg the layout leaves no room under the last row, and the Messages button would lie over its button.
    <div className="space-y-6 pb-24 lg:pb-0">
      <StudySwitch open="Gaps" openGaps={gaps.filter((g) => g.gap_status === "open").length}>
        Questions your courses don&apos;t answer yet. Study them next, or turn them into a post.
      </StudySwitch>
      <GapsPanel gaps={gaps.map(toGapView)} canDraft={canAccessPath(user, "/admin/blog/new")} />
    </div>
  )
}
