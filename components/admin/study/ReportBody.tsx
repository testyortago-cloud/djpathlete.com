// components/admin/study/ReportBody.tsx — a report's words, the same on the Report tab and on paper: modules, their
// chapters, then the text. Only what is under each line, its sources, is up to the page. On paper no heading is split or
// left alone at the foot of a page, and no paragraph's sources go over to the next one.
import type { ReactNode } from "react"
import { HEADINGS } from "@/components/admin/study/write-up-words"
import type { OverviewSectionView } from "@/lib/study/overview-view"
import type { ReportModuleView } from "@/lib/study/report-view"

/**
 * Many a course is one file with the course's own name, and that name need not be said twice in a row. A chapter's name
 * comes from its file's, with spaces for dashes, so those and capitals do not count.
 */
const sameName = (a: string, b: string) => {
  const plain = (name: string) =>
    name
      .replace(/[-_\s]+/g, " ")
      .trim()
      .toLowerCase()
  return plain(a) === plain(b)
}

export function ReportBody({
  modules,
  under,
  anchor,
  foot,
}: {
  modules: ReportModuleView[]
  /** The heading right above, on paper: when the only module has the same name, it is not said twice. */
  under?: string
  /** The id a link to a module goes to. */
  anchor?: (id: string) => string
  foot: (line: OverviewSectionView["lines"][number]) => ReactNode
}) {
  return modules.map((m) => (
    <section key={m.id} className="mt-8 border-t border-border pt-6 wrap-anywhere first:mt-0">
      {!(modules.length === 1 && m.title === under) && (
        <h3
          id={anchor?.(m.id)}
          // Below the bar at the top of the page when a link jumps here.
          className="scroll-mt-24 text-xl font-semibold break-inside-avoid break-after-avoid text-primary"
        >
          {m.title}
        </h3>
      )}
      {!m.chapters.length && (
        <p className="mt-2 text-muted-foreground">Nothing in this module could be backed up by its files.</p>
      )}
      {m.chapters.map((chapter, i) => (
        <section key={i} className="mt-6">
          {!(m.chapters.length === 1 && sameName(chapter.title, m.title)) && (
            <h4 className="text-lg font-semibold break-inside-avoid break-after-avoid text-primary">{chapter.title}</h4>
          )}
          {chapter.sections.map((s) => (
            <div key={s.key} className="mt-4">
              <h5 className="font-medium break-inside-avoid break-after-avoid text-primary">
                {HEADINGS[s.key] ?? s.key}
              </h5>
              {s.key === "teaching" ? (
                <div className="mt-2 space-y-4">
                  {s.lines.map((paragraph, n) => (
                    <Cited key={n} text={paragraph.text}>
                      {foot(paragraph)}
                    </Cited>
                  ))}
                </div>
              ) : (
                <ul className="mt-2 list-disc space-y-3 pl-5">
                  {s.lines.map((line, n) => (
                    <li key={n}>
                      <Cited text={line.text}>{foot(line)}</Cited>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ))}
        </section>
      ))}
    </section>
  ))
}

function Cited({ text, children }: { text: string; children: ReactNode }) {
  return (
    <div className="space-y-1 print:break-inside-avoid">
      <p>{text}</p>
      {children}
    </div>
  )
}
