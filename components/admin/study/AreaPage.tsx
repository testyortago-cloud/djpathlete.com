// components/admin/study/AreaPage.tsx — one body area: its courses, modules and topics, and the questions about it that
// the courses do not answer. Each opens where it is dealt with; nothing is changed here.
import type { ReactNode } from "react"
import Link from "next/link"
import { ArrowLeft } from "lucide-react"
import { DeleteArea } from "@/components/admin/study/OwnArea"
import { GapBadge, TopicBadges, timesAskedLine } from "@/components/admin/study/StateBadges"
import {
  DataTable,
  DataTableBadge,
  DataTableCard,
  DataTableCell,
  DataTableHead,
  DataTableHeader,
  DataTableRow,
} from "@/components/ui/data-table"
import type { AreaCourse, AreaModule, StudyArea } from "@/lib/study/areas"
import { isOwnArea } from "@/lib/study/body-areas"
import type { GapView } from "@/lib/study/question-view"
import type { TopicView } from "@/lib/study/topic-view"

const ADD_A_COURSE = { href: "/admin/study#add-a-course", name: "Add a course" }
const ASK = { href: "/admin/study/ask", name: "Ask a question" }
/** 44 px high on a phone. */
export const LINK = "inline-flex min-h-11 items-center underline-offset-2 md:min-h-0"
/** What has a column of its own on a computer is under the name on a phone. */
const COLUMN = "hidden whitespace-nowrap md:table-cell"
export const UNDER = "flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-muted-foreground md:hidden"

export function AreaPage({
  own: { area, label, courses, modules, topics, gaps, toStudy },
  anyModules,
}: {
  own: StudyArea
  /** False when no course of the business has modules. */
  anyModules: boolean
}) {
  const nothing = !courses.length && !modules.length && !topics.length && !gaps.length
  return (
    <div className="space-y-6">
      <header>
        <Link href="/admin/study" className={`${LINK} gap-1.5 text-sm text-muted-foreground hover:text-primary`}>
          <ArrowLeft className="size-4" aria-hidden="true" />
          Study
        </Link>
        <div className="mt-2 flex flex-wrap items-start justify-between gap-3">
          <h1 className="min-w-0 font-heading text-xl font-semibold wrap-anywhere text-primary sm:text-2xl">{label}</h1>
          {area && isOwnArea(area) && <DeleteArea area={{ code: area, label }} />}
        </div>
        <p className="mt-1 text-sm text-muted-foreground">
          {area
            ? "What you have about this body area, and what your courses don't answer yet."
            : "What you have that is not about one body area, and what your courses don't answer yet."}
        </p>
      </header>
      {nothing ? (
        <Empty next={ADD_A_COURSE}>
          {area
            ? "There is nothing about this body area yet. Add a course about it, and you will find it here."
            : "There is nothing here yet. A course or topic that is not about one body area will be here."}
        </Empty>
      ) : (
        <>
          <Part id="courses" title="Courses" count={courses.length}>
            {courses.length ? (
              <CourseTable courses={courses} />
            ) : (
              <Empty next={ADD_A_COURSE}>
                {area ? "No course is about this area yet." : "No general courses yet."}
              </Empty>
            )}
          </Part>
          {anyModules && (
            <Part id="modules" title="Modules" count={modules.length}>
              {modules.length ? (
                <ModuleTable modules={modules} />
              ) : (
                <Empty next={ASK}>
                  {area ? "No module is about this area yet." : "No general modules yet."} To find a single page, ask
                  your courses a question.
                </Empty>
              )}
            </Part>
          )}
          <Part id="topics" title="Topics" count={topics.length}>
            {topics.length ? (
              <TopicTable topics={topics} />
            ) : (
              <Empty next={{ href: "/admin/study/topics", name: "Suggest topics" }}>
                {area ? "No topics for this area yet." : "No general topics yet."}
              </Empty>
            )}
          </Part>
          <Part
            id="questions"
            title="Questions your courses don't answer"
            count={`${toStudy} to study`}
            link={gaps.length > 0 && { href: "/admin/study/gaps", name: "Open the gap list" }}
          >
            {gaps.length ? (
              <GapTable gaps={gaps} />
            ) : (
              <Empty next={ASK}>
                {area ? "No questions about this area yet." : "No general questions yet."} When you ask something your
                courses don&apos;t cover, it is added to your gap list.
              </Empty>
            )}
          </Part>
        </>
      )}
    </div>
  )
}

type Next = { href: string; name: string }
const NextLink = ({ href, name }: Next) => (
  <Link href={href} className={`${LINK} text-sm font-medium text-primary underline`}>
    {name}
  </Link>
)

function Part({
  id,
  title,
  count,
  link,
  children,
}: {
  id: string
  title: string
  count: number | string
  link?: Next | false
  children: ReactNode
}) {
  return (
    <section aria-labelledby={id} className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-x-4">
        <h2 id={id} className="text-base font-semibold text-primary">
          {title}{" "}
          <DataTableBadge tone="info" className="ml-1 align-middle font-body tracking-normal">
            {count}
          </DataTableBadge>
        </h2>
        {link && <NextLink {...link} />}
      </div>
      {children}
    </section>
  )
}

const Empty = ({ next, children }: { next: Next; children: ReactNode }) => (
  <DataTableCard className="p-4 text-sm text-muted-foreground">
    <p>{children}</p>
    <NextLink {...next} />
  </DataTableCard>
)

const Name = ({ href, children }: { href: string; children: string }) => (
  <Link href={href} className={`${LINK} font-medium text-primary hover:underline`}>
    {children}
  </Link>
)

function CourseTable({ courses }: { courses: AreaCourse[] }) {
  return (
    <DataTableCard>
      <DataTable>
        <DataTableHeader>
          <DataTableHead>Course</DataTableHead>
          <DataTableHead className={COLUMN}>About this area</DataTableHead>
          <DataTableHead className={COLUMN}>Status</DataTableHead>
        </DataTableHeader>
        <tbody>
          {courses.map((c) => {
            const status = <DataTableBadge tone={c.status.tone}>{c.status.label}</DataTableBadge>
            return (
              <DataTableRow key={c.id}>
                <DataTableCell className="w-full wrap-anywhere">
                  <Name href={`/admin/study/courses/${c.id}`}>{c.title}</Name>
                  {c.source && <p className="text-xs text-muted-foreground">{c.source}</p>}
                  <div className={`${UNDER} mt-1`}>
                    {c.howMuch}
                    {status}
                  </div>
                </DataTableCell>
                <DataTableCell muted className={COLUMN}>
                  {c.howMuch}
                </DataTableCell>
                <DataTableCell className={COLUMN}>{status}</DataTableCell>
              </DataTableRow>
            )
          })}
        </tbody>
      </DataTable>
    </DataTableCard>
  )
}

function ModuleTable({ modules }: { modules: AreaModule[] }) {
  return (
    <DataTableCard>
      <DataTable>
        <DataTableHeader>
          <DataTableHead>Module</DataTableHead>
          <DataTableHead className={COLUMN}>About this area</DataTableHead>
        </DataTableHeader>
        <tbody>
          {modules.map((m) => (
            <DataTableRow key={m.id}>
              <DataTableCell className="w-full wrap-anywhere">
                <Name href={`/admin/study/courses/${m.course_id}#module-${m.id}`}>{m.title}</Name>
                <p className="text-xs text-muted-foreground">{m.course}</p>
                <div className={`${UNDER} mt-1`}>{m.howMuch}</div>
              </DataTableCell>
              <DataTableCell muted className={COLUMN}>
                {m.howMuch}
              </DataTableCell>
            </DataTableRow>
          ))}
        </tbody>
      </DataTable>
    </DataTableCard>
  )
}

function TopicTable({ topics }: { topics: TopicView[] }) {
  return (
    <DataTableCard>
      <DataTable>
        <DataTableHeader>
          <DataTableHead>Topic</DataTableHead>
        </DataTableHeader>
        <tbody>
          {topics.map((t) => (
            <DataTableRow key={t.id}>
              <DataTableCell className="wrap-anywhere">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <Name href={`/admin/study/topics/${t.id}`}>{t.title}</Name>
                  <TopicBadges topic={t} />
                </div>
              </DataTableCell>
            </DataTableRow>
          ))}
        </tbody>
      </DataTable>
    </DataTableCard>
  )
}

function GapTable({ gaps }: { gaps: GapView[] }) {
  return (
    <DataTableCard>
      <DataTable>
        <DataTableHeader>
          <DataTableHead>Question</DataTableHead>
          <DataTableHead className={COLUMN}>Times asked</DataTableHead>
          <DataTableHead className={COLUMN}>Status</DataTableHead>
        </DataTableHeader>
        <tbody>
          {gaps.map((g) => (
            <DataTableRow key={g.id}>
              <DataTableCell className="w-full wrap-anywhere">
                <p>{g.question}</p>
                <div className={`${UNDER} mt-1`}>
                  <GapBadge gap={g} />
                  {timesAskedLine(g)}
                </div>
              </DataTableCell>
              <DataTableCell muted className={COLUMN}>
                {timesAskedLine(g)}
              </DataTableCell>
              <DataTableCell className={COLUMN}>
                <GapBadge gap={g} />
              </DataTableCell>
            </DataTableRow>
          ))}
        </tbody>
      </DataTable>
    </DataTableCard>
  )
}
