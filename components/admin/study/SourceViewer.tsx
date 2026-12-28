"use client"

// components/admin/study/SourceViewer.tsx — one read file, as Darren reads it: each page's picture beside the
// words found on it, a document's sections, or the timed transcript of a Loom or a video. Opens at ?page=N, or for a
// Loom or a video at ?t=<seconds>, with the lines up to ?to=<seconds> marked. Source links name both.
import { useEffect, useRef } from "react"
import Link from "next/link"
import { useRouter } from "next/navigation"
import { ArrowLeft, ExternalLink, Eye } from "lucide-react"
import { PasteTranscript } from "@/components/admin/study/PasteTranscript"
import { STUDY_API, studyApi } from "@/components/admin/study/study-api"
import { useRefreshWhile } from "@/components/admin/study/WriteUpPanel"
import type { StudyFileStatus } from "@/lib/db/study-files"
import type { StudyFilePages, StudySegment } from "@/lib/study/file-pages"
import { formatLoomTime, loomAtUrl } from "@/lib/study/loom"
import { joinPageLines } from "@/lib/study/page-lines"
import type { StudyFileKind } from "@/lib/validators/study"

const pageId = (n: number) => `page-${n}`
/** By position, not by time: two lines can start at the same second. */
const lineId = (index: number) => `line-${index}`

/** A line that is gone to, also with the keyboard, stops below the bar at the top and the video. */
const BELOW_VIDEO = "html { scroll-padding-top: calc(45vh + 6rem) }"

/** The line playing at `second`: the last one starting at or before it. */
export function lineAt(segments: StudySegment[], second: number): StudySegment | null {
  let hit: StudySegment | null = null
  for (const s of segments) if (s.start <= second) hit = s
  return hit
}

/** The lines a link names: all from `second` to `until`, or else the one playing at `second`. */
function linesAt(segments: StudySegment[], second: number, until: number | null): StudySegment[] {
  const named = until === null ? [] : segments.filter((s) => s.start >= second && s.end <= until)
  if (named.length > 0) return named
  const playing = lineAt(segments, second)
  return playing ? [playing] : []
}

function goToPage(n: number) {
  document.getElementById(pageId(n))?.scrollIntoView({ block: "start" })
  const url = new URL(window.location.href)
  url.searchParams.set("page", String(n))
  window.history.replaceState(null, "", url)
}

const UNREAD = "rounded-xl border border-border bg-white p-6 text-sm text-muted-foreground shadow-sm"

/**
 * A Loom is read from its transcript, so its page offers the box itself: to paste one, or another after one that
 * could not be read. Saving starts the read.
 */
function LoomTranscript({
  fileId,
  fileName,
  sourceUrl,
  says,
  label,
}: {
  fileId: string
  fileName: string
  sourceUrl: string | null
  says: string
  label: string
}) {
  const router = useRouter()
  return (
    <div className={`${UNREAD} space-y-3`}>
      <p>{says}</p>
      <PasteTranscript
        label={label}
        name={fileName}
        sourceUrl={sourceUrl}
        onSave={async (text) => {
          await studyApi(`${STUDY_API}/files/${fileId}/transcript`, "PUT", { text })
          router.refresh()
        }}
      />
    </div>
  )
}

/** Being read: the page refreshes until the words are there. */
function BeingRead() {
  useRefreshWhile(true)
  return <p className={UNREAD}>Study is reading this file.</p>
}

export function SourceViewer({
  courseId,
  file,
  fileName,
  data,
  initialPage,
  initialSecond = null,
  initialUntil = null,
}: {
  courseId: string
  file: {
    id: string
    kind: StudyFileKind
    status: StudyFileStatus
    status_reason: string | null
    source_url: string | null
  }
  fileName: string
  /** Null when the file has not been read yet. */
  data: StudyFilePages | null
  initialPage: number | null
  /** ?t= of a Loom or a video: the line covering that second is marked and scrolled to. */
  initialSecond?: number | null
  /** ?to=: where the stretch that starts at ?t= ends. All its lines are marked. */
  initialUntil?: number | null
}) {
  const isLoom = file.kind === "loom"
  const video = useRef<HTMLVideoElement>(null)
  const segments = data?.segments ?? []
  const marked = initialSecond !== null ? linesAt(segments, initialSecond, initialUntil) : []
  const firstMarked = marked.length > 0 ? segments.indexOf(marked[0]) : null
  useEffect(() => {
    if (firstMarked !== null) document.getElementById(lineId(firstMarked))?.scrollIntoView({ block: "start" })
    else if (initialPage) document.getElementById(pageId(initialPage))?.scrollIntoView({ block: "start" })
  }, [initialPage, firstMarked])

  function playFrom(second: number) {
    if (!video.current) return
    video.current.currentTime = second
    // Rejected when the video can't be played here; its own controls show that.
    video.current.play()?.catch(() => {})
  }

  const pages = data?.pages ?? []
  const sections = data?.sections ?? []
  const total = pages.length

  return (
    <div className="space-y-6">
      <Link
        href={`/admin/study/courses/${courseId}`}
        className="inline-flex min-h-11 items-center gap-1.5 text-sm text-muted-foreground hover:text-primary md:min-h-0"
      >
        <ArrowLeft className="size-4" aria-hidden="true" />
        Back to the course
      </Link>

      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h1 className="break-words font-heading text-xl font-semibold text-primary sm:text-2xl">{fileName}</h1>
          {segments.length > 0 && (
            <p className="mt-1 text-sm text-muted-foreground">
              Transcript, {formatLoomTime(segments.at(-1)!.end)} long
            </p>
          )}
          {total > 0 && (
            <p className="mt-1 text-sm text-muted-foreground">
              {total} {total === 1 ? "page" : "pages"}
            </p>
          )}
        </div>
        {isLoom && file.source_url && (
          <a
            href={file.source_url}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex h-11 items-center gap-2 rounded-md border border-border bg-white px-4 text-sm font-medium text-primary shadow-sm hover:bg-surface md:h-10"
          >
            <ExternalLink className="size-4" aria-hidden="true" />
            Open in Loom
          </a>
        )}
        {total > 1 && (
          <label className="flex items-center gap-2 text-sm text-muted-foreground">
            Go to
            <select
              aria-label="Go to page"
              defaultValue={initialPage && initialPage <= total ? initialPage : 1}
              onChange={(e) => goToPage(Number(e.target.value))}
              className="h-11 rounded-md border border-border bg-white px-3 text-sm text-foreground shadow-sm md:h-10"
            >
              {pages.map((p) => (
                <option key={p.n} value={p.n}>
                  Page {p.n} of {total}
                </option>
              ))}
            </select>
          </label>
        )}
      </div>

      {/* Nothing to show yet: not read, or a Loom whose saved transcript had no lines in it. */}
      {(!data || (isLoom && segments.length === 0)) &&
        (isLoom && file.status === "uploaded" ? (
          <LoomTranscript
            fileId={file.id}
            fileName={fileName}
            sourceUrl={file.source_url}
            says="Study reads a Loom from its transcript."
            label="Paste the transcript"
          />
        ) : isLoom && (file.status === "unreadable" || file.status === "failed") ? (
          <LoomTranscript
            fileId={file.id}
            fileName={fileName}
            sourceUrl={file.source_url}
            says={file.status_reason ?? "Study couldn't read this transcript."}
            label="Paste again"
          />
        ) : file.status === "processing" ? (
          <BeingRead />
        ) : (
          <p className={UNREAD}>
            This file hasn&apos;t been read yet. Go back to the course and press &quot;Read files&quot;.
          </p>
        ))}

      {pages.map((p) => (
        <section
          key={p.n}
          id={pageId(p.n)}
          aria-label={`Page ${p.n} of ${total}`}
          className="scroll-mt-20 rounded-xl border border-border bg-white shadow-sm"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2">
            <h2 className="text-sm font-semibold text-primary">
              Page {p.n} of {total}
            </h2>
            {p.readBy === "vision" && (
              <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
                <Eye className="size-3.5" aria-hidden="true" />
                Read from the picture
              </span>
            )}
          </div>
          <div className="grid gap-4 p-4 md:grid-cols-2">
            {p.imageUrl ? (
              // eslint-disable-next-line @next/next/no-img-element -- a signed Storage URL that expires; next/image would cache it
              <img
                src={p.imageUrl}
                alt={`Page ${p.n}`}
                loading={p.n === (initialPage ?? 1) ? "eager" : "lazy"}
                className="h-auto w-full rounded-md border border-border"
              />
            ) : (
              <div />
            )}
            <div className="whitespace-pre-wrap text-sm leading-relaxed text-foreground">
              {/* The lines of a page read from its picture are the reader's own, one label to a line. */}
              {(p.readBy === "text" ? joinPageLines(p.text) : p.text) || (
                <span className="text-muted-foreground">No words on this page.</span>
              )}
            </div>
          </div>
        </section>
      ))}

      {data?.videoUrl && (
        // Stays in view under the top bar, so a time far down the transcript still plays where it can be seen.
        <div className="sticky top-16 z-10 -mx-2 bg-background px-2 py-2">
          <style>{BELOW_VIDEO}</style>
          <video
            ref={video}
            // #t= makes the player open at that second by itself.
            src={initialSecond !== null ? `${data.videoUrl}#t=${initialSecond}` : data.videoUrl}
            controls
            playsInline
            preload="metadata"
            aria-label={fileName}
            className="max-h-[45vh] w-full rounded-xl border border-border bg-black shadow-sm"
          />
        </div>
      )}
      {data?.framesError && <p className="text-sm text-muted-foreground">{data.framesError}</p>}

      {segments.length > 0 && (
        <ol
          aria-label="Transcript"
          className="divide-y divide-border rounded-xl border border-border bg-white shadow-sm"
        >
          {segments.map((s, i) => {
            const at = isLoom ? loomAtUrl(file.source_url, s.start) : null
            return (
              <li
                key={i}
                id={lineId(i)}
                className={`flex gap-4 px-4 py-3 text-sm ${data?.videoUrl ? "scroll-mt-6" : "scroll-mt-20"} ${marked.includes(s) ? "bg-accent/15" : ""}`}
              >
                {at ? (
                  <a
                    href={at}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={`Open the Loom at ${formatLoomTime(s.start)}`}
                    className="w-16 shrink-0 font-mono text-primary underline-offset-2 hover:underline max-md:-my-3 max-md:py-3"
                  >
                    {formatLoomTime(s.start)}
                  </a>
                ) : data?.videoUrl ? (
                  <button
                    type="button"
                    onClick={() => playFrom(s.start)}
                    aria-label={`Play from ${formatLoomTime(s.start)}`}
                    className="w-16 shrink-0 text-left font-mono text-primary underline-offset-2 hover:underline max-md:-my-3 max-md:py-3"
                  >
                    {formatLoomTime(s.start)}
                  </button>
                ) : (
                  <span className="w-16 shrink-0 font-mono text-muted-foreground">{formatLoomTime(s.start)}</span>
                )}
                <span className="leading-relaxed text-foreground">{s.text}</span>
              </li>
            )
          })}
        </ol>
      )}

      {sections.map((s, i) => (
        <section key={i} className="rounded-xl border border-border bg-white p-6 shadow-sm">
          {s.heading && <h2 className="mb-3 font-heading text-lg font-semibold text-primary">{s.heading}</h2>}
          <div className="whitespace-pre-wrap text-sm leading-relaxed text-foreground">{s.text}</div>
        </section>
      ))}
    </div>
  )
}
