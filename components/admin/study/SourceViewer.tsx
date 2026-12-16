"use client"

// components/admin/study/SourceViewer.tsx — one read file, as Darren reads it: each page's picture beside the
// words found on it, or a document's sections. Opens at ?page=N (search results will link there).
import { useEffect } from "react"
import Link from "next/link"
import { ArrowLeft, Eye } from "lucide-react"
import type { StudyFilePages } from "@/lib/study/file-pages"

const pageId = (n: number) => `page-${n}`

function goToPage(n: number) {
  document.getElementById(pageId(n))?.scrollIntoView({ block: "start" })
  const url = new URL(window.location.href)
  url.searchParams.set("page", String(n))
  window.history.replaceState(null, "", url)
}

export function SourceViewer({
  courseId,
  fileName,
  data,
  initialPage,
}: {
  courseId: string
  fileName: string
  /** Null when the file has not been read yet. */
  data: StudyFilePages | null
  initialPage: number | null
}) {
  useEffect(() => {
    if (initialPage) document.getElementById(pageId(initialPage))?.scrollIntoView({ block: "start" })
  }, [initialPage])

  const pages = data?.pages ?? []
  const sections = data?.sections ?? []
  const total = pages.length

  return (
    <div className="space-y-6">
      <Link
        href={`/admin/study/courses/${courseId}`}
        className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-primary"
      >
        <ArrowLeft className="size-4" aria-hidden="true" />
        Back to the course
      </Link>

      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="min-w-0">
          <h1 className="break-words font-heading text-xl font-semibold text-primary sm:text-2xl">{fileName}</h1>
          {total > 0 && (
            <p className="mt-1 text-sm text-muted-foreground">
              {total} {total === 1 ? "page" : "pages"}
            </p>
          )}
        </div>
        {total > 1 && (
          <label className="flex items-center gap-2 text-sm text-muted-foreground">
            Go to
            <select
              aria-label="Go to page"
              defaultValue={initialPage && initialPage <= total ? initialPage : 1}
              onChange={(e) => goToPage(Number(e.target.value))}
              className="h-10 rounded-md border border-border bg-white px-3 text-sm text-foreground shadow-sm"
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

      {!data && (
        <p className="rounded-xl border border-border bg-white p-6 text-sm text-muted-foreground shadow-sm">
          This file hasn&apos;t been read yet. Go back to the course and press &quot;Read files&quot;.
        </p>
      )}

      {pages.map((p) => (
        <section
          key={p.n}
          id={pageId(p.n)}
          aria-label={`Page ${p.n} of ${total}`}
          className="scroll-mt-6 rounded-xl border border-border bg-white shadow-sm"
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
              {p.text || <span className="text-muted-foreground">No words on this page.</span>}
            </div>
          </div>
        </section>
      ))}

      {sections.map((s, i) => (
        <section key={i} className="rounded-xl border border-border bg-white p-6 shadow-sm">
          {s.heading && <h2 className="mb-3 font-heading text-lg font-semibold text-primary">{s.heading}</h2>}
          <div className="whitespace-pre-wrap text-sm leading-relaxed text-foreground">{s.text}</div>
        </section>
      ))}
    </div>
  )
}
