// components/admin/study/AreaCards.tsx — on the Study page: one card a body area, with how much there is about it. The
// whole card opens the area's own page.
import { Fragment } from "react"
import Link from "next/link"
import { DataTableBadge } from "@/components/ui/data-table"
import { AddArea } from "@/components/admin/study/OwnArea"
import type { StudyArea } from "@/lib/study/areas"
import { GENERAL } from "@/lib/study/topic-view"
import { cn } from "@/lib/utils"

/** "4 courses", or nothing when there are none. */
const count = (n: number, one: string, more = `${one}s`) => (n ? [`${n} ${n === 1 ? one : more}`] : [])

function whatIsThere({ courses, modules, topics, gaps, toStudy }: StudyArea): string[] {
  const main = [...count(courses.length, "course"), ...count(topics.length, "topic")]
  // Its page has these too, so a card with only these is not empty.
  const rest = [...count(modules.length, "module"), ...count(gaps.length - toStudy, "post started", "posts started")]
  const there = main.length ? main : rest
  return there.length || toStudy ? there : ["Nothing yet"]
}

export function AreaCards({ areas }: { areas: StudyArea[] }) {
  return (
    <section aria-labelledby="body-areas" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h2 id="body-areas" className="text-base font-semibold text-primary">
          Start from a body area
        </h2>
        <AddArea />
      </div>
      <ul role="list" className="grid grid-cols-2 gap-3 sm:grid-cols-3">
        {areas.map((own) => {
          const there = whatIsThere(own)
          const code = own.area ?? GENERAL
          return (
            // On a phone General is alone on the last row.
            <li key={code} className={cn(code === GENERAL && "max-sm:col-span-2")}>
              <Link
                href={`/admin/study/areas/${code}`}
                className="flex h-full flex-col items-start gap-1 rounded-xl border border-border bg-white p-4 text-sm shadow-sm max-sm:px-3 transition-colors hover:border-primary hover:bg-primary/5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
              >
                <p className="text-base font-semibold text-primary">{own.label}</p>
                {there.length > 0 && (
                  <p className="text-muted-foreground">
                    {there.map((some, i) => (
                      <Fragment key={some}>
                        {i > 0 && " · "}
                        <span className="whitespace-nowrap">{some}</span>
                      </Fragment>
                    ))}
                  </p>
                )}
                {own.toStudy > 0 && (
                  // On one line on most phones. On a narrow one it takes two, for which a pill is too round.
                  <DataTableBadge tone="info" className="max-sm:rounded-lg max-sm:px-1.5">
                    {count(own.toStudy, "question")} to study
                  </DataTableBadge>
                )}
              </Link>
            </li>
          )
        })}
      </ul>
    </section>
  )
}
