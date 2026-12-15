import { GraduationCap } from "lucide-react"
import { requirePermission } from "@/lib/permissions/guard"

export const metadata = { title: "Study | Admin | DJP Athlete" }

export default async function AdminStudyPage() {
  await requirePermission("study")

  return (
    <div>
      <h1 className="font-heading text-xl sm:text-2xl font-semibold text-primary">Study</h1>
      <p className="mt-1 mb-6 text-sm text-muted-foreground">Your courses in one place, summed up and easy to find.</p>

      <div className="rounded-xl border border-border bg-white p-10 text-center shadow-sm">
        <GraduationCap className="mx-auto size-8 text-muted-foreground" aria-hidden="true" />
        <h2 className="mt-3 text-base font-semibold text-primary">Add your first course</h2>
        <p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">
          Upload a course&apos;s PDFs, slides and videos. Each one gets an overview with every point linked to its
          source.
        </p>
      </div>
    </div>
  )
}
