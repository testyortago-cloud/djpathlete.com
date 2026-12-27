import { ArrowLeft } from "lucide-react"
import Link from "next/link"
import { Arrange } from "@/components/admin/study/Arrange"
import { listStudyCourses } from "@/lib/db/study-courses"
import { listStudyFolders } from "@/lib/db/study-folders"
import { requirePermission } from "@/lib/permissions/guard"
import { resolveAdminTenant } from "@/lib/tenancy/resolve"

export const metadata = { title: "Organize | Study | Admin | DJP Athlete" }

export default async function AdminStudyOrganizePage() {
  await requirePermission("study")
  const { businessId } = await resolveAdminTenant()
  const [courses, folders] = await Promise.all([listStudyCourses(businessId), listStudyFolders(businessId)])

  return (
    <div className="space-y-4">
      <Link
        href="/admin/study"
        className="inline-flex min-h-11 items-center gap-1.5 text-sm text-muted-foreground hover:text-primary md:min-h-0"
      >
        <ArrowLeft className="size-4" aria-hidden="true" />
        All courses
      </Link>
      <div>
        <h1 className="font-heading text-xl font-semibold text-primary sm:text-2xl">Organize your courses</h1>
        <p className="mt-1 max-w-xl text-sm text-muted-foreground">
          Put your courses in folders. Drag a course to a folder, or press Move next to it.
        </p>
      </div>
      {courses.length > 0 ? (
        <Arrange
          items={courses.map(({ id, title, source }) => ({ id, name: title, under: source ?? undefined }))}
          start={{ groups: folders, place: Object.fromEntries(courses.map((c) => [c.id, c.folder_id])) }}
          back="/admin/study"
        />
      ) : (
        <p className="rounded-xl border border-border bg-white px-4 py-3 text-sm text-muted-foreground shadow-sm">
          There are no courses to organize yet. Add one on the Study page first.
        </p>
      )}
    </div>
  )
}
