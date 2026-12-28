"use client"

// components/admin/study/TopicPage.tsx — one topic: what all the courses say about it, side by side, where they agree
// and differ, and when to refer on. Making the page, and how that is going, is in WriteUpPanel.tsx.
import { useState, type ReactNode } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { ArrowLeft, Check, CircleCheck, TriangleAlert } from "lucide-react"
import { Button } from "@/components/ui/button"
import { WriteUpFlagsContext } from "@/components/admin/study/LineFlag"
import { PointList, PointRow } from "@/components/admin/study/Points"
import { STUDY_API, messageOf, refreshAfter, studyApi } from "@/components/admin/study/study-api"
import { TAP, useRefreshWhile, WriteUpPanel } from "@/components/admin/study/WriteUpPanel"
import type { WriteUpFlags } from "@/lib/db/study-line-flags"
import type { CoursePoints, TopicBody, TopicPageView } from "@/lib/study/topic-page"
import { cn } from "@/lib/utils"

const INTRO =
  "What all your courses say about this topic, side by side. Every point links to the page or moment it came from."

export function TopicPage({
  topic,
  view,
  outOfDate,
  flags,
  referGap,
}: {
  topic: { id: string; title: string; area: string; kept: boolean }
  /** Null when its page was never started. */
  view: TopicPageView | null
  /** The files have changed since the finished page was made. */
  outOfDate: boolean
  /** The lines he flagged on it. */
  flags: WriteUpFlags | null
  /** When to refer on is on the list of gaps. */
  referGap: boolean
}) {
  const writing = view?.state === "writing"
  useRefreshWhile(writing)
  const finished = view?.finished
  return (
    <div className="space-y-6">
      <header className="space-y-3">
        <Link
          href="/admin/study/topics"
          className="inline-flex min-h-11 items-center gap-1.5 text-sm text-muted-foreground hover:text-primary md:min-h-0"
        >
          <ArrowLeft className="size-4" aria-hidden="true" />
          All topics
        </Link>
        <h1 className="font-heading text-xl font-semibold text-primary wrap-anywhere sm:text-2xl">{topic.title}</h1>
        <dl className="grid gap-x-3 gap-y-1 text-sm sm:grid-cols-[8rem_1fr] sm:gap-y-2">
          <dt className="text-muted-foreground">Body area</dt>
          <dd>{topic.area}</dd>
          {!!finished?.courses.length && (
            <>
              <dt className="text-muted-foreground">From your courses</dt>
              <dd>
                <ul role="list" className="flex flex-col gap-x-4 sm:flex-row sm:flex-wrap sm:gap-y-1">
                  {finished.courses.map((c) => (
                    <li key={c.id} className="wrap-anywhere">
                      {c.here ? (
                        <Link
                          href={`/admin/study/courses/${c.id}`}
                          className="inline-flex min-h-11 items-center underline underline-offset-2 hover:text-primary md:min-h-0"
                        >
                          {c.title}
                        </Link>
                      ) : (
                        <span className="text-muted-foreground">{c.title}</span>
                      )}
                    </li>
                  ))}
                </ul>
              </dd>
            </>
          )}
        </dl>
        {finished?.covered && <CheckedLine topicId={topic.id} page={finished} writing={writing} />}
      </header>

      <div className="space-y-8 rounded-xl border border-border bg-white px-4 py-4 text-sm shadow-sm sm:px-6">
        <WriteUpPanel
          id={topic.id}
          kind="page"
          view={view}
          filesChanged={outOfDate}
          intro={topic.kept ? INTRO : `${INTRO} This topic is a suggestion. Making its page keeps it in your list.`}
          writing="Writing this page. This takes a few minutes. You can leave this page."
        >
          {(page) =>
            page.covered ? (
              <WriteUpFlagsContext value={flags}>
                <Sections page={page} referGap={referGap} />
              </WriteUpFlagsContext>
            ) : (
              <p className="text-base">None of your courses cover this yet.</p>
            )
          }
        </WriteUpPanel>
      </div>
    </div>
  )
}

/** Whether somebody has read this text and marked it, and the button to do or undo that: not while a new one is written. */
function CheckedLine({
  topicId,
  page: { checked, generatedAt },
  writing,
}: {
  topicId: string
  page: TopicBody
  writing: boolean
}) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)

  async function send(method: "PUT" | "DELETE") {
    setBusy(true)
    try {
      await studyApi(`${STUDY_API}/topics/${topicId}/checked`, method, { generated_at: generatedAt })
    } catch (err) {
      toast.error(messageOf(err))
    } finally {
      setBusy(false)
      // Refused or not, show the page as it is now: it may have been made again.
      void refreshAfter(router)
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 text-sm">
      {checked ? (
        <>
          <p className="flex items-center gap-1.5 font-medium text-success">
            <CircleCheck className="size-4 shrink-0" aria-hidden="true" />
            Checked {checked.by && `by ${checked.by} `}on {checked.on}
          </p>
          {!writing && (
            <Button variant="outline" className={TAP} disabled={busy} onClick={() => void send("DELETE")}>
              Undo
            </Button>
          )}
        </>
      ) : (
        <>
          <p className="text-muted-foreground">Not checked yet</p>
          {!writing && (
            <Button variant="outline" className={TAP} disabled={busy} onClick={() => void send("PUT")}>
              <Check /> Mark as checked
            </Button>
          )}
        </>
      )}
    </div>
  )
}

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="space-y-3">
      <h2 className="text-base font-semibold text-primary">{title}</h2>
      {children}
    </section>
  )
}

const Nothing = ({ children }: { children: string }) => <p className="text-muted-foreground">{children}</p>
const CARD = "min-w-0 space-y-3 rounded-lg border border-border p-4"

/** One box a course, side by side where there is room: never more than three across. */
function ByCourse({ points }: { points: CoursePoints[] }) {
  return (
    <div
      className={cn(
        "grid items-start gap-4",
        points.length > 1 && "md:grid-cols-2",
        points.length > 2 && "xl:grid-cols-3",
      )}
    >
      {points.map(({ course, lines }) => (
        <div key={course.id} className={CARD}>
          <h3 className="font-semibold text-primary wrap-anywhere">{course.title}</h3>
          <PointList points={lines} />
        </div>
      ))}
    </div>
  )
}

function Sections({
  page: { courses, says, agree, differ, handsOn, refer },
  referGap,
}: {
  page: TopicBody
  referGap: boolean
}) {
  return (
    <>
      <Section title="What your courses say">
        {says.length ? <ByCourse points={says} /> : <Nothing>What they say is in the sections below.</Nothing>}
      </Section>
      {courses.length === 1 ? (
        <Nothing>Only one of your courses covers this, so there is nothing to compare it with.</Nothing>
      ) : (
        <>
          <Section title="Where they agree">
            {agree.length ? (
              <PointList points={agree} />
            ) : (
              <Nothing>We found nothing that two of your courses both say.</Nothing>
            )}
          </Section>
          <Section title="Where they differ">
            {differ.length ? (
              differ.map(({ about, sides }, i) => (
                <div key={i} className="space-y-2">
                  <h3 className="font-medium text-primary wrap-anywhere">{about}</h3>
                  <div className="grid gap-4 md:grid-cols-2">
                    {sides.map(({ course, ...side }) => (
                      <div key={course.id} className={CARD}>
                        <h4 className="font-semibold text-primary wrap-anywhere">{course.title}</h4>
                        <PointRow points={[side]} />
                      </div>
                    ))}
                  </div>
                </div>
              ))
            ) : (
              <Nothing>We found nothing your courses disagree on.</Nothing>
            )}
          </Section>
        </>
      )}
      <Section title="Hands-on options">
        {handsOn.length ? (
          <ByCourse points={handsOn} />
        ) : (
          <Nothing>Your courses don&apos;t give any hands-on options for this.</Nothing>
        )}
      </Section>
      {/* The safety section: the only one in a colour. */}
      <section className="space-y-3 rounded-lg border-2 border-error bg-error/5 p-4">
        <h2 className="flex items-center gap-2 text-lg font-semibold text-error">
          <TriangleAlert className="size-5 shrink-0" aria-hidden="true" />
          When to refer on
        </h2>
        {refer.length ? (
          <div className="text-base">
            <PointList points={refer} />
          </div>
        ) : (
          <div>
            <p>Your courses don&apos;t say when to refer this on.</p>
            {referGap && (
              <Link
                href="/admin/study/gaps"
                className="inline-flex min-h-11 items-center underline underline-offset-2 hover:text-primary md:mt-2 md:min-h-0"
              >
                It is on your list of gaps
              </Link>
            )}
          </div>
        )}
      </section>
    </>
  )
}
