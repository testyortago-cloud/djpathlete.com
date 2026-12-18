"use client"

// components/admin/study/CourseOverview.tsx — the ways to study a course, at the top of its page. The overview, with the
// picture and the sources of each point; the report, in CourseReport.tsx; and the slides, in CourseSlides.tsx, drawn from
// the overview. Making either of the first two, and how that is going, is in WriteUpPanel.tsx. Listen is still to come.
import { useEffect, useRef, useState } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { FileText, GraduationCap, Headphones, Presentation, ScrollText } from "lucide-react"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { CourseReport } from "@/components/admin/study/CourseReport"
import { CourseSlides } from "@/components/admin/study/CourseSlides"
import { SourceLinks } from "@/components/admin/study/SourceLinks"
import { HEADINGS } from "@/components/admin/study/write-up-words"
import { FilesChanged, isOutOfDate, WriteUpPanel } from "@/components/admin/study/WriteUpPanel"
import type { OverviewChange } from "@/lib/study/overview-changes"
import type { OverviewView } from "@/lib/study/overview-view"
import type { ReportView } from "@/lib/study/report-view"

type Finished = NonNullable<OverviewView["finished"]>
type Sections = Finished["course"]
type Point = Sections[number]["lines"][number]

const SOON = [
  {
    value: "listen",
    name: "Listen",
    icon: Headphones,
    text: "Coming soon: the course read aloud, to listen to in the car.",
  },
]
const TABS = [
  { value: "overview", name: "Overview", icon: ScrollText },
  { value: "report", name: "Report", icon: FileText },
  ...SOON,
  { value: "slides", name: "Slides", icon: Presentation },
]

// Two by two on a phone, one row above that. The colours are spelled out so the open tab never takes the default look.
const SWITCH =
  "grid w-full grid-cols-2 gap-1 rounded-lg bg-white p-1 shadow-sm ring-1 ring-border group-data-[orientation=horizontal]/tabs:h-auto sm:inline-flex sm:w-fit"
const TAB =
  "h-10 gap-2 px-4 font-semibold text-muted-foreground hover:bg-primary/10 hover:text-primary data-[state=active]:bg-primary data-[state=active]:text-white data-[state=active]:shadow-sm data-[state=active]:hover:bg-primary data-[state=active]:hover:text-white"

export function CourseOverview({
  courseId,
  overview,
  changes,
  report,
  reportChanges,
}: {
  courseId: string
  overview: OverviewView | null
  /** What is different in the course's files since the finished overview was made. */
  changes: OverviewChange[]
  report: ReportView | null
  /** The same since the finished report was made. */
  reportChanges: OverviewChange[]
}) {
  const router = useRouter()
  const overviewTab = useRef<HTMLButtonElement>(null)
  const deck = useRef<HTMLDivElement>(null)
  const writing = overview?.state === "writing" || report?.state === "writing"

  // The same refresh as file reading: every 5 s while one is being written, then it stops.
  useEffect(() => {
    if (!writing) return
    const timer = setInterval(() => router.refresh(), 5000)
    return () => clearInterval(timer)
  }, [writing, router])

  const finished = overview?.finished ?? null
  return (
    <section aria-labelledby="study-ways" className="rounded-xl border border-border bg-white shadow-sm">
      <Tabs defaultValue="overview" className="gap-0">
        <div className="space-y-3 border-b border-border px-6 py-4">
          <h2 id="study-ways" className="flex items-center gap-2 text-base font-semibold text-primary">
            <GraduationCap className="size-5 text-muted-foreground" aria-hidden="true" />
            Study this course
          </h2>
          <TabsList aria-labelledby="study-ways" className={SWITCH}>
            {TABS.map(({ value, name, icon: Icon }) => (
              <TabsTrigger
                key={value}
                value={value}
                className={TAB}
                ref={value === "overview" ? overviewTab : undefined}
                // Pressed, not just passed over with the arrow keys: from here on the arrow keys turn the slides.
                onClick={() => value === "slides" && deck.current?.focus({ preventScroll: true })}
              >
                <Icon aria-hidden="true" />
                {name}
              </TabsTrigger>
            ))}
          </TabsList>
        </div>

        <TabsContent value="overview" className="space-y-6 px-6 py-4 text-sm">
          <WriteUpPanel
            courseId={courseId}
            kind="overview"
            view={overview}
            changes={changes}
            intro="A short summary of each module and of the whole course. Every point links to the page or moment it came from."
            writing="Writing the overview. This takes a few minutes."
          >
            {(finished) => <FinishedOverview overview={finished} />}
          </WriteUpPanel>
        </TabsContent>
        <TabsContent value="report" className="space-y-6 px-6 py-4 text-sm">
          <WriteUpPanel
            courseId={courseId}
            kind="report"
            view={report}
            changes={reportChanges}
            intro="A longer write-up of every file, to read from start to finish. Every paragraph links to the page or moment it came from."
            writing="Writing the report. This takes a few minutes, or up to 25 for a course with many files. You can leave this page."
          >
            {(finished) => <CourseReport courseId={courseId} modules={finished.modules} />}
          </WriteUpPanel>
        </TabsContent>
        {SOON.map(({ value, text }) => (
          <TabsContent key={value} value={value} className="px-6 py-4 text-sm text-muted-foreground">
            {text}
          </TabsContent>
        ))}
        <TabsContent value="slides" className="space-y-4 px-6 py-4 text-sm">
          {overview && isOutOfDate(overview, changes) && (
            <FilesChanged changes={changes}>
              <p>To bring the slides up to date, make the overview again on the Overview tab.</p>
            </FilesChanged>
          )}
          <CourseSlides
            courseId={courseId}
            finished={finished}
            deckRef={deck}
            // Focusing a tab opens it, and the keyboard is not left on a button that has gone.
            onOpenOverview={() => overviewTab.current?.focus()}
          />
        </TabsContent>
      </Tabs>
    </section>
  )
}

function FinishedOverview({ overview }: { overview: Finished }) {
  const { course, modules } = overview
  return (
    <>
      {course.length > 0 && (
        <div className="space-y-4">
          <h3 className="font-semibold text-primary">The whole course</h3>
          <SectionList sections={course} />
        </div>
      )}
      {modules.map((m) => (
        <div key={m.id} className="space-y-4 border-t border-border pt-4 first:border-t-0 first:pt-0">
          <h3 className="font-semibold text-primary">{m.title}</h3>
          {m.sections.length ? (
            <SectionList sections={m.sections} />
          ) : (
            <p className="text-muted-foreground">Nothing in this module could be backed up by its files.</p>
          )}
        </div>
      ))}
    </>
  )
}

function SectionList({ sections }: { sections: Sections }) {
  return sections.map((s) => (
    <div key={s.key}>
      <h4 className="font-medium text-primary">{HEADINGS[s.key] ?? s.key}</h4>
      {/* Safari stops calling a list without bullets a list, unless told. */}
      <ul role="list" className="mt-2 space-y-4">
        {withKeys(s.lines).map(([key, l]) => (
          <PointRow key={key} point={l} />
        ))}
      </ul>
    </div>
  ))
}

/**
 * Keys made of the point itself, not its place: when a new overview arrives, an open picture must not turn into another
 * point's. A point that is there twice is told apart by counting.
 */
function withKeys(points: Point[]): [string, Point][] {
  const seen = new Map<string, number>()
  return points.map((point) => {
    const self = JSON.stringify(point)
    const n = seen.get(self) ?? 0
    seen.set(self, n + 1)
    return [`${n} ${self}`, point]
  })
}

/** One point: its picture on the left (above, on a phone), its words and sources beside it. */
function PointRow({ point }: { point: Point }) {
  const source = point.sources.find((s) => s.pictureUrl)
  return (
    <li className="flex flex-col gap-3 sm:flex-row sm:gap-4">
      {source?.pictureUrl && <PointPicture source={source} url={source.pictureUrl} text={point.text} />}
      <div className="min-w-0 flex-1 space-y-1 wrap-anywhere">
        <p>{point.text}</p>
        <SourceLinks sources={point.sources} />
      </div>
    </li>
  )
}

/** A point's picture, and the same one large in a dialog. Nothing at all when it cannot be loaded. */
function PointPicture({ source, url, text }: { source: Point["sources"][number]; url: string; text: string }) {
  const [failed, setFailed] = useState(false)
  if (failed) return null
  return (
    <Dialog>
      <DialogTrigger
        aria-label={`Enlarge: ${source.label}`}
        // The size of a slide, fixed, so nothing moves when it loads. A photo of another shape fits inside it, uncropped.
        className="flex h-30 w-40 shrink-0 cursor-zoom-in items-center self-start sm:justify-center rounded-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
      >
        {/* eslint-disable-next-line @next/next/no-img-element -- our route redirects to a signed address; next/image would cache it */}
        <img
          src={url}
          alt=""
          loading="lazy"
          // It can fail before React is listening, so look once on mount too.
          ref={(img) => {
            if (img?.complete && img.naturalWidth === 0) setFailed(true)
          }}
          onError={() => setFailed(true)}
          className="max-h-full max-w-full rounded-md border border-border"
        />
      </DialogTrigger>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader className="text-left">
          <DialogTitle className="pr-6 leading-snug wrap-anywhere">{source.label}</DialogTitle>
          <DialogDescription className="text-foreground wrap-anywhere">{text}</DialogDescription>
        </DialogHeader>
        {/* eslint-disable-next-line @next/next/no-img-element -- as above */}
        <img
          src={url}
          alt=""
          onError={(e) => (e.currentTarget.hidden = true)}
          className="mx-auto max-h-[60dvh] max-w-full rounded-md border border-border"
        />
        {source.href && (
          <DialogFooter>
            <Button asChild variant="outline">
              <Link href={source.href}>Open the source</Link>
            </Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  )
}
