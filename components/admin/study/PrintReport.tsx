"use client"

// components/admin/study/PrintReport.tsx — the report on paper, upright, on whichever of A4 and Letter the printer has.
import { useEffect, useState } from "react"
import { PrintBar } from "@/components/admin/study/PrintBar"
import { ReportBody } from "@/components/admin/study/ReportBody"
import { unreadNote } from "@/components/admin/study/write-up-words"
import type { ReportView } from "@/lib/study/report-view"

const PAGE = "@page { margin: 18mm }"

export function PrintReport({
  title,
  report: { madeOn, unreadFiles, modules },
}: {
  title: string
  report: NonNullable<ReportView["finished"]>
}) {
  const [ready, setReady] = useState(false)
  useEffect(() => {
    let gone = false
    // The words take their places on the pages in their own font.
    void Promise.resolve(document.fonts?.ready).then(() => !gone && setReady(true))
    return () => {
      gone = true
    }
  }, [])
  return (
    <div>
      <style>{PAGE}</style>
      <PrintBar
        ready={ready}
        waiting="Getting the report ready. The print box opens by itself."
        hint="Choose “Save as PDF” in it."
      />
      <div className="print-document mx-auto max-w-3xl bg-white p-8 leading-relaxed text-black print:max-w-none print:text-[11pt]">
        <h2 className="text-2xl font-semibold wrap-anywhere">{title}</h2>
        <p className="mt-1 mb-6 text-sm text-neutral-600">
          Report made on {madeOn}.{unreadFiles > 0 && ` ${unreadNote(unreadFiles)}`}
        </p>
        <ReportBody
          modules={modules}
          under={title}
          foot={({ sources }) => (
            <p className="text-[0.8em] text-neutral-600">{sources.map((s) => s.label).join(" · ")}</p>
          )}
        />
      </div>
    </div>
  )
}
