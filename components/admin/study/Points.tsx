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
import { TAP } from "@/components/admin/study/WriteUpPanel"
import type { OverviewSectionView } from "@/lib/study/overview-view"
import { cn } from "@/lib/utils"

/** `courses` are named when a point can be from more than one. */
type Point = OverviewSectionView["lines"][number] & { courses?: string[] }

export function PointList({ points }: { points: Point[] }) {
  return (
    // Safari stops calling a list without bullets a list, unless told.
    <ul role="list" className="space-y-4">
      {withKeys(byPicture(points)).map(([key, group]) => (
        <li key={key}>
          <PointRow points={group} />
        </li>
      ))}
    </ul>
  )
}

const pictured = (point: Point) => point.sources.find((s) => s.pictureUrl)

/** Points one after another with the same picture go together, so that it is shown once. Their order stays. */
function byPicture(points: Point[]): Point[][] {
  const groups: Point[][] = []
  for (const point of points) {
    const url = pictured(point)?.pictureUrl
    const last = groups.at(-1)
    if (last && url && pictured(last[0])?.pictureUrl === url) last.push(point)
    else groups.push([point])
  }
  return groups
}

/**
 * Keys made of the points themselves, not their place: when a new overview arrives, an open picture must not turn into
 * another point's. What is there twice is told apart by counting.
 */
function withKeys<T>(items: T[]): [string, T][] {
  const seen = new Map<string, number>()
  return items.map((item) => {
    const self = JSON.stringify(item)
    const n = seen.get(self) ?? 0
    seen.set(self, n + 1)
    return [`${n} ${self}`, item]
  })
}

/** Points of one picture: that on the left (above, where there is little room), and beside it each one's words and sources. */
export function PointRow({ points }: { points: Point[] }) {
  const source = pictured(points[0])
  return (
    <div className="@container">
      <div className="flex flex-col gap-3 @md:flex-row @md:gap-4">
        {source?.pictureUrl && (
          <PointPicture source={source} url={source.pictureUrl} texts={points.map((p) => p.text)} />
        )}
        {points.length === 1 ? (
          <PointWords point={points[0]} />
        ) : (
          <ul role="list" className="min-w-0 flex-1 space-y-4">
            {withKeys(points).map(([key, point]) => (
              <li key={key}>
                <PointWords point={point} />
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  )
}

function PointWords({ point }: { point: Point }) {
  return (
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
  )
}

/** How a picture is getting on. It can be there, or fail, before React is listening: so it is looked at on mount too. */
function usePicture() {
  const [state, setState] = useState<"loading" | "there" | "failed">("loading")
  const settled = (img: HTMLImageElement) => setState(img.naturalWidth === 0 ? "failed" : "there")
  return {
    state,
    img: {
      ref: (img: HTMLImageElement | null) => {
        if (img?.complete) settled(img)
      },
      onLoad: () => setState("there"),
      onError: () => setState("failed"),
    },
  }
}

/** The place of a picture that is on its way: a slow phone must not show it as an empty white square. */
const ON_ITS_WAY = "animate-pulse rounded-md bg-muted"

/** The X of a dialog is 16 px. Here nothing else closes it, so on a phone 44 px around it can be pressed. */
const CLOSE_TAP =
  "max-md:*:data-[slot=dialog-close]:after:absolute max-md:*:data-[slot=dialog-close]:after:-inset-3.5 max-md:*:data-[slot=dialog-close]:after:content-['']"

/** The picture, and the same one large in a dialog, with the points it is for. Nothing at all when it cannot be loaded. */
export function PointPicture({
  source,
  url,
  texts,
}: {
  source: Point["sources"][number]
  url: string
  texts: string[]
}) {
  const { state, img } = usePicture()
  if (state === "failed") return null
  return (
    <Dialog>
      <DialogTrigger
        aria-label={`Enlarge: ${source.label}`}
        // The size of a slide, fixed, so nothing moves when it loads. A photo of another shape fits inside it, uncropped.
        className={cn(
          "flex h-30 w-40 shrink-0 cursor-zoom-in items-center self-start sm:justify-center rounded-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary",
          state === "loading" && ON_ITS_WAY,
        )}
      >
        {/* eslint-disable-next-line @next/next/no-img-element -- our route redirects to a signed address; next/image would cache it */}
        <img
          src={url}
          alt=""
          loading="lazy"
          {...img}
          className={cn("max-h-full max-w-full rounded-md", state === "there" && "border border-border")}
        />
      </DialogTrigger>
      <DialogContent className={cn("max-h-[90dvh] overflow-y-auto sm:max-w-3xl", CLOSE_TAP)}>
        <DialogHeader className="text-left">
          <DialogTitle className="pr-6 leading-snug wrap-anywhere">{source.label}</DialogTitle>
          <DialogDescription className="space-y-2 text-foreground wrap-anywhere">
            {texts.map((text, i) => (
              <span key={i} className="block">
                {text}
              </span>
            ))}
          </DialogDescription>
        </DialogHeader>
        <LargePicture url={url} />
        {source.href && (
          <DialogFooter>
            <Button asChild variant="outline" className={TAP}>
              <Link href={source.href}>Open the source</Link>
            </Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  )
}

function LargePicture({ url }: { url: string }) {
  const { state, img } = usePicture()
  if (state === "failed") return null
  return (
    <div className={cn(state === "loading" && `aspect-[4/3] max-h-[60dvh] ${ON_ITS_WAY}`)}>
      {/* eslint-disable-next-line @next/next/no-img-element -- as above */}
      <img
        src={url}
        alt=""
        {...img}
        className={cn("mx-auto max-h-[60dvh] max-w-full rounded-md", state === "there" && "border border-border")}
      />
    </div>
  )
}
