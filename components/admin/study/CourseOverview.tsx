"use client"

// components/admin/study/CourseOverview.tsx — the ways to study a course, at the top of its page. The overview, with the
// picture and the sources of each point; the report, in CourseReport.tsx; that report read aloud, in CourseAudio.tsx; and
// the slides, in CourseSlides.tsx, drawn from the overview. Making any of the first three, and how that is going, is in
// WriteUpPanel.tsx. The course's files and modules, and adding more, are the last tab.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react"
import { FileText, FolderOpen, GraduationCap, Headphones, Presentation, ScrollText } from "lucide-react"
import { Button } from "@/components/ui/button"
import { DataTableBadge } from "@/components/ui/data-table"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { CourseAudio } from "@/components/admin/study/CourseAudio"
import { CourseReport } from "@/components/admin/study/CourseReport"
import { CourseSlides } from "@/components/admin/study/CourseSlides"
import { WriteUpFlagsContext } from "@/components/admin/study/LineFlag"
import { PointList } from "@/components/admin/study/Points"
import { HEADINGS } from "@/components/admin/study/write-up-words"
import { FilesChanged, isOutOfDate, useRefreshWhile, WriteUpPanel } from "@/components/admin/study/WriteUpPanel"
import type { WriteUpFlags } from "@/lib/db/study-line-flags"
import type { WriteUpKind } from "@/lib/db/study-outputs"
import { REPORT_FIRST, type AudioView } from "@/lib/study/audio-view"
import type { OverviewChange } from "@/lib/study/overview-changes"
import type { OverviewView } from "@/lib/study/overview-view"
import type { ReportView } from "@/lib/study/report-view"
import { cn } from "@/lib/utils"

type Finished = NonNullable<OverviewView["finished"]>
type Sections = Finished["course"]

const TABS = [
  { value: "overview", name: "Overview", icon: ScrollText },
  { value: "report", name: "Report", icon: FileText },
  { value: "listen", name: "Listen", icon: Headphones },
  { value: "slides", name: "Slides", icon: Presentation },
  { value: "files", name: "Files", icon: FolderOpen },
]

/** A link to a module (an area page has them) is to #module-<id>, which is on the Files tab. */
const MODULE_PLACE = /^#(module-.+)$/

/**
 * The tab last open on a course, kept for the browser tab, so Back from one of its files comes back to it. Storage
 * that can't be used (blocked, full) only means the page opens on its usual tab.
 */
const tabKey = (courseId: string) => `study-course-tab:${courseId}`
function keptTab(courseId: string): string | null {
  try {
    const kept = sessionStorage.getItem(tabKey(courseId))
    return TABS.some((t) => t.value === kept) ? kept : null
  } catch {
    return null
  }
}
function keepTab(courseId: string, tab: string) {
  try {
    sessionStorage.setItem(tabKey(courseId), tab)
  } catch {}
}

// Two by two on a phone, Files across the bottom; one row above that, wrapping if it must. The colours are spelled out
// so the open tab never takes the default look.
const SWITCH =
  "grid w-full grid-cols-2 gap-1 rounded-lg bg-white p-1 shadow-sm ring-1 ring-border group-data-[orientation=horizontal]/tabs:h-auto sm:flex sm:w-fit sm:flex-wrap"
const TAB =
  "h-11 gap-2 md:h-10 px-4 font-semibold max-sm:last:col-span-2 text-muted-foreground hover:bg-primary/10 hover:text-primary data-[state=active]:bg-primary data-[state=active]:text-white data-[state=active]:shadow-sm data-[state=active]:hover:bg-primary data-[state=active]:hover:text-white"

export function CourseOverview({
  courseId,
  courseTitle,
  overview,
  changes,
  report,
  reportChanges,
  audio,
  flags,
  files,
  fileCount,
  filesNeedHim,
}: {
  courseId: string
  courseTitle: string
  overview: OverviewView | null
  /** What is different in the course's files since the finished overview was made. */
  changes: OverviewChange[]
  report: ReportView | null
  /** The same since the finished report was made. */
  reportChanges: OverviewChange[]
  audio: AudioView | null
  /** The lines he flagged in each. */
  flags: Record<WriteUpKind, WriteUpFlags | null>
  /** The modules and files, and the box to add more. Kept on the page on every tab, so uploads carry on. */
  files: ReactNode
  fileCount: number
  /** A file waits on him (fileNeedsHim): the page opens on Files. So it does with no files, to add some. */
  filesNeedHim: boolean
}) {
  const [tab, setTab] = useState(filesNeedHim || fileCount === 0 ? "files" : "overview")
  // The module a #module-<id> address is for, until Files is open and it has been gone to. Read before GoToPlace
  // takes the # out of the address: GoToPlace cannot go there itself, the module is out of sight. Before paint on a
  // move within the app; on a full load the server can't see the #, so the first tab shows for a moment. Without one,
  // the tab he last had open on this course. Chosen once: run again (React does in development), the # is gone by then
  // and the kept tab would win over the module.
  const toModule = useRef<string | null>(null)
  const chosen = useRef(false)
  useLayoutEffect(() => {
    if (chosen.current) return
    chosen.current = true
    const place = MODULE_PLACE.exec(window.location.hash)?.[1]
    if (place) {
      toModule.current = place
      setTab("files")
      return
    }
    const kept = keptTab(courseId)
    if (kept) setTab(kept)
  }, [courseId])
  useEffect(() => {
    if (tab !== "files" || !toModule.current) return
    document.getElementById(toModule.current)?.scrollIntoView()
    toModule.current = null
  }, [tab])
  const overviewTab = useRef<HTMLButtonElement>(null)
  const reportTab = useRef<HTMLButtonElement>(null)
  const deck = useRef<HTMLDivElement>(null)
  useRefreshWhile([overview, report, audio].some((v) => v?.state === "writing"))

  const finished = overview?.finished ?? null
  return (
    <section aria-labelledby="study-ways" className="rounded-xl border border-border bg-white shadow-sm">
      <Tabs
        value={tab}
        onValueChange={(next) => {
          setTab(next)
          keepTab(courseId, next)
        }}
        className="gap-0"
      >
        <div className="space-y-3 border-b border-border px-4 py-4 sm:px-6">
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
                ref={value === "overview" ? overviewTab : value === "report" ? reportTab : undefined}
                // Pressed, not just passed over with the arrow keys: from here on the arrow keys turn the slides.
                onClick={() => value === "slides" && deck.current?.focus({ preventScroll: true })}
              >
                <Icon aria-hidden="true" />
                {name}
                {value === "files" && (
                  <DataTableBadge tone="info" className={cn("px-1.5 py-0", tab === "files" && "bg-white")}>
                    {fileCount}
                  </DataTableBadge>
                )}
              </TabsTrigger>
            ))}
          </TabsList>
        </div>

        <TabsContent value="overview" className="space-y-6 px-4 py-4 text-sm sm:px-6">
          <WriteUpPanel
            id={courseId}
            kind="overview"
            view={overview}
            changes={changes}
            intro="A short summary of each module and of the whole course. Every point links to the page or moment it came from."
            writing="Writing the overview. This takes a few minutes."
          >
            {(finished) => (
              <WriteUpFlagsContext value={flags.overview}>
                <FinishedOverview overview={finished} />
              </WriteUpFlagsContext>
            )}
          </WriteUpPanel>
        </TabsContent>
        <TabsContent value="report" className="space-y-6 px-4 py-4 text-sm sm:px-6">
          <WriteUpPanel
            id={courseId}
            kind="report"
            view={report}
            changes={reportChanges}
            intro="A longer write-up of every file, to read from start to finish. Every paragraph links to the page or moment it came from."
            writing="Writing the report. This takes a few minutes, or up to 25 for a course with many files. You can leave this page."
          >
            {(finished) => (
              <WriteUpFlagsContext value={flags.report}>
                <CourseReport courseId={courseId} modules={finished.modules} />
              </WriteUpFlagsContext>
            )}
          </WriteUpPanel>
        </TabsContent>
        {/* Kept on the page once there is something to hear, so looking at another tab does not stop it. */}
        <TabsContent
          value="listen"
          forceMount={audio?.finished ? true : undefined}
          hidden={tab !== "listen"}
          className="space-y-6 px-4 py-4 text-sm sm:px-6"
        >
          {!audio && !report?.finished ? (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="text-muted-foreground">{REPORT_FIRST}</p>
              <Button size="sm" className="max-md:h-11" onClick={() => reportTab.current?.focus()}>
                Open the report
              </Button>
            </div>
          ) : (
            <WriteUpPanel
              id={courseId}
              kind="audio"
              view={audio}
              reportChanged={audio?.finished?.reportChanged}
              intro="Your report read aloud, to listen to on your phone or in the car. The words are underneath, with where they came from."
              writing="Making the audio. This takes a few minutes, or up to 25 for a long report. You can leave this page."
            >
              {(finished) => (
                <WriteUpFlagsContext value={flags.audio}>
                  <CourseAudio key={finished.url} courseTitle={courseTitle} audio={finished} />
                </WriteUpFlagsContext>
              )}
            </WriteUpPanel>
          )}
        </TabsContent>
        <TabsContent value="slides" className="space-y-4 px-4 py-4 text-sm sm:px-6">
          {overview && isOutOfDate(overview, changes.length > 0) && (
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
        {/* Always on the page: an upload or the 5 s refresh of a file being read carries on while another tab is open. */}
        <TabsContent value="files" forceMount hidden={tab !== "files"} className="space-y-6 px-4 py-4 text-sm sm:px-6">
          {files}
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
      <div className="mt-2">
        <PointList points={s.lines} />
      </div>
    </div>
  ))
}
