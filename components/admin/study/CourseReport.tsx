// components/admin/study/CourseReport.tsx — the finished report on the Report tab: what is in it, then the document.
import Link from "next/link"
import { Printer } from "lucide-react"
import { Button } from "@/components/ui/button"
import { LineFoot } from "@/components/admin/study/LineFlag"
import { ReportBody } from "@/components/admin/study/ReportBody"
import { TAP } from "@/components/admin/study/WriteUpPanel"
import type { ReportModuleView } from "@/lib/study/report-view"
import { cn } from "@/lib/utils"

const anchor = (id: string) => `study-report-${id}`

export function CourseReport({ courseId, modules }: { courseId: string; modules: ReportModuleView[] }) {
  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-3">
        {modules.length > 1 && (
          <nav aria-label="In this report" className="min-w-0 space-y-2 wrap-anywhere">
            <p className="font-medium">In this report</p>
            <ul role="list" className="space-y-1">
              {modules.map((m) => (
                <li key={m.id}>
                  {/* Not <a>: Next does not know the address that makes, and the way back to it shows the page he came from. */}
                  <Link
                    href={`#${anchor(m.id)}`}
                    className="inline-flex min-h-11 items-center underline underline-offset-2 hover:text-primary md:min-h-0"
                  >
                    {m.title}
                  </Link>
                </li>
              ))}
            </ul>
          </nav>
        )}
        <Button asChild variant="outline" className={cn(TAP, "ml-auto")}>
          <a href={`/admin/study/courses/${courseId}/report/print`} target="_blank" rel="noopener">
            <Printer aria-hidden="true" /> Save as PDF
          </a>
        </Button>
      </div>
      <div className="max-w-3xl text-base leading-relaxed">
        <ReportBody modules={modules} anchor={anchor} foot={(line) => <LineFoot line={line} />} />
      </div>
    </>
  )
}
