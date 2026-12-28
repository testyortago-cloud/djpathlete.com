// The report on paper: "Save as PDF" opens it in a new tab.
import { NothingToPrint } from "@/components/admin/study/NothingToPrint"
import { PrintReport } from "@/components/admin/study/PrintReport"
import { loadForPrint, printTitle } from "@/lib/study/print-gate"
import { toReportView } from "@/lib/study/report-view"

type Props = { params: Promise<{ id: string }> }

export const generateMetadata = ({ params }: Props) => printTitle(params, "Report")

export default async function AdminStudyReportPrintPage({ params }: Props) {
  const { course, output, sources } = await loadForPrint(params, "report")
  const finished = output && toReportView(output, sources, course.title).finished
  if (!finished) return <NothingToPrint courseId={course.id}>Make the report first.</NothingToPrint>
  return <PrintReport title={course.title} report={finished} />
}
