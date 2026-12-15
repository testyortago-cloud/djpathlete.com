import { Library } from "lucide-react"
import { requirePermission } from "@/lib/permissions/guard"
import { StudyUploader } from "@/components/admin/study/StudyUploader"

export const metadata = { title: "Study | Admin | DJP Athlete" }

export default async function AdminStudyPage() {
  await requirePermission("study")

  return (
    <div>
      <h1 className="font-heading text-xl sm:text-2xl font-semibold text-primary">Study</h1>
      <p className="mt-1 mb-6 text-sm text-muted-foreground">Your courses in one place, summed up and easy to find.</p>

      <div className="rounded-xl border border-border bg-white shadow-sm">
        <div className="border-b border-border px-6 py-4">
          <h2 className="flex items-center gap-2 text-base font-semibold text-primary">
            <Library className="size-5 text-muted-foreground" aria-hidden="true" />
            Add a course
          </h2>
          <p className="mt-1 max-w-xl text-sm text-muted-foreground">
            Upload a course&apos;s PDFs, documents, pictures and videos. A folder becomes a course, and each folder
            inside it becomes a module.
          </p>
        </div>
        <StudyUploader />
      </div>
    </div>
  )
}
