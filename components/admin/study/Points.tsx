"use client"

// components/admin/study/Points.tsx — the points of a finished write-up, each with its picture and its sources: on a
// course's overview, and on a topic's page.
import { useState } from "react"
import Link from "next/link"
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
import { SourceLinks } from "@/components/admin/study/SourceLinks"
import type { OverviewSectionView } from "@/lib/study/overview-view"

/** `courses` are named when a point can be from more than one. */
type Point = OverviewSectionView["lines"][number] & { courses?: string[] }

export function PointList({ points }: { points: Point[] }) {
  return (
    // Safari stops calling a list without bullets a list, unless told.
    <ul role="list" className="space-y-4">
      {withKeys(points).map(([key, point]) => (
        <li key={key}>
          <PointRow point={point} />
        </li>
      ))}
    </ul>
  )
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

/** One point: its picture on the left (above, where there is little room), its words and sources beside it. */
export function PointRow({ point }: { point: Point }) {
  const source = point.sources.find((s) => s.pictureUrl)
  return (
    <div className="@container">
      <div className="flex flex-col gap-3 @md:flex-row @md:gap-4">
        {source?.pictureUrl && <PointPicture source={source} url={source.pictureUrl} text={point.text} />}
        <div className="min-w-0 flex-1 space-y-1 wrap-anywhere">
          <p>{point.text}</p>
          {point.courses && (
            <ul role="list" aria-label="Courses" className="flex flex-wrap gap-1.5 py-0.5">
              {point.courses.map((title, i) => (
                <li key={i} className="rounded-md bg-primary/10 px-2 py-0.5 text-xs font-medium text-primary">
                  {title}
                </li>
              ))}
            </ul>
          )}
          <SourceLinks sources={point.sources} />
        </div>
      </div>
    </div>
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
