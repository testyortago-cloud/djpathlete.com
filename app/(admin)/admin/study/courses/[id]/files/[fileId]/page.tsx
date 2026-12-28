import { notFound } from "next/navigation"
import { z } from "zod"
import { requirePermission } from "@/lib/permissions/guard"
import { resolveAdminTenant } from "@/lib/tenancy/resolve"
import { getStudyFile } from "@/lib/db/study-files"
import { loadStudyFilePages } from "@/lib/study/file-pages"
import { SourceViewer } from "@/components/admin/study/SourceViewer"

export const metadata = { title: "File | Study | Admin | DJP Athlete" }

export default async function AdminStudyFilePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string; fileId: string }>
  searchParams: Promise<{ page?: string; t?: string; to?: string }>
}) {
  await requirePermission("study")
  const { id, fileId } = await params
  // A malformed id would reach Postgres as a uuid cast error (a 500); it names no file, so it is a 404.
  if (!z.guid().safeParse(id).success || !z.guid().safeParse(fileId).success) notFound()
  const { businessId } = await resolveAdminTenant()
  const file = await getStudyFile(businessId, fileId)
  if (!file || file.course_id !== id) notFound()
  const data = await loadStudyFilePages(file)
  const query = await searchParams
  const page = Number(query.page)
  const second = Number(query.t)
  const until = Number(query.to)

  return (
    <SourceViewer
      courseId={id}
      file={{
        id: file.id,
        kind: file.kind,
        status: file.status,
        status_reason: file.status_reason,
        source_url: file.source_url,
      }}
      fileName={file.original_name}
      data={data}
      initialPage={Number.isInteger(page) && page > 0 ? page : null}
      initialSecond={query.t !== undefined && Number.isFinite(second) && second >= 0 ? second : null}
      initialUntil={Number.isFinite(until) ? until : null}
    />
  )
}
