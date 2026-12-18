// The report on paper: "Save as PDF" opens it in a new tab.
import { NothingToPrint } from "@/components/admin/study/NothingToPrint"
import { PrintReport } from "@/components/admin/study/PrintReport"
import { loadForPrint } from "@/lib/study/print-gate"
import { toReportView } from "@/lib/study/report-view"

export const metadata = { title: "Report | Study | Admin | DJP Athlete" }

export default async function AdminStudyReportPrintPage({ params }: { params: Promise<{ id: string }> }) {
  const { course, output, sources } = await loadForPrint(params, "report")
  const finished = output && toReportView(output, sources).finished
  if (!finished) return <NothingToPrint courseId={course.id}>Make the report first.</NothingToPrint>
  return <PrintReport title={course.title} madeOn={finished.madeOn} modules={finished.modules} />
}
