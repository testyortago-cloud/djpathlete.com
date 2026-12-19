"use client"

// components/admin/study/CourseSlides.tsx — the Slides tab: the finished overview as a deck, one slide at a time.
// Nothing moves by itself.
import { useEffect, useMemo, useRef, useState, type RefObject } from "react"
import { ArrowLeft, ArrowRight, Maximize, Minimize, Printer } from "lucide-react"
import { Button } from "@/components/ui/button"
import { SourceLinks } from "@/components/admin/study/SourceLinks"
import { TAP } from "@/components/admin/study/WriteUpPanel"
import type { OverviewView } from "@/lib/study/overview-view"
import { toSlideDeck, type Slide } from "@/lib/study/slide-deck"
import { cn } from "@/lib/utils"

/** How far a finger goes, in px, before it is a swipe. */
const SWIPE = 50

export function CourseSlides({
  courseId,
  finished,
  deckRef,
  onOpenOverview,
}: {
  courseId: string
  finished: OverviewView["finished"]
  /** The deck itself, so that opening the tab can put the keyboard in it. */
  deckRef: RefObject<HTMLDivElement | null>
  onOpenOverview: () => void
}) {
  const slides = useMemo(() => (finished ? toSlideDeck(finished) : []), [finished])
  if (!finished) {
    return (
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-muted-foreground">Make the overview first. The slides are made from it.</p>
        <Button size="sm" className="max-md:h-11" onClick={onOpenOverview}>
          Open the overview
        </Button>
      </div>
    )
  }
  if (!slides.length) {
    return (
      <p className="text-muted-foreground">The overview has no points from your modules, so there are no slides.</p>
    )
  }
  return <Deck slides={slides} printHref={`/admin/study/courses/${courseId}/slides/print`} deckRef={deckRef} />
}

function Deck({
  slides,
  printHref,
  deckRef,
}: {
  slides: Slide[]
  printHref: string
  deckRef: RefObject<HTMLDivElement | null>
}) {
  const [index, setIndex] = useState(0)
  const [full, setFull] = useState(false)
  const touch = useRef<{ x: number; y: number } | null>(null)
  const last = slides.length - 1
  // A new overview can have fewer slides than the one being looked at.
  const at = Math.min(index, last)
  const go = (by: 1 | -1) => setIndex(Math.max(0, Math.min(last, at + by)))

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const by = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0
      // With Alt or Command, the arrows are the browser's own Back and Forward.
      if (!by || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return
      // Only with the keyboard in the deck, or nowhere in particular. In a field, a menu or the tabs the arrows are theirs.
      const deck = deckRef.current
      const on = e.target as Node
      if (!deck || !(deck.contains(on) || on.contains(deck))) return
      e.preventDefault()
      setIndex(Math.max(0, Math.min(last, at + by)))
    }
    document.addEventListener("keydown", onKey)
    return () => document.removeEventListener("keydown", onKey)
  }, [at, last, deckRef])

  useEffect(() => {
    const onChange = () => setFull(!!document.fullscreenElement)
    document.addEventListener("fullscreenchange", onChange)
    return () => document.removeEventListener("fullscreenchange", onChange)
  }, [])

  // aria-disabled, not disabled: a disabled button lets go of the keyboard, and the arrow keys would stop at the last slide.
  const step = cn(TAP, "aria-disabled:cursor-default aria-disabled:opacity-50")
  return (
    <div
      ref={deckRef}
      role="group"
      aria-label="Slides"
      tabIndex={-1}
      className={cn(
        "flex touch-pan-y touch-pinch-zoom flex-col gap-4 bg-white outline-none",
        full && "h-full p-4 sm:p-8",
      )}
      onTouchStart={(e) => {
        // Two fingers zoom, and one finger moves a page that is zoomed in. Neither is a swipe.
        const one = e.touches.length === 1 && (window.visualViewport?.scale ?? 1) <= 1
        touch.current = one ? { x: e.touches[0].clientX, y: e.touches[0].clientY } : null
      }}
      onTouchEnd={(e) => {
        if (!touch.current) return
        const dx = e.changedTouches[0].clientX - touch.current.x
        const dy = e.changedTouches[0].clientY - touch.current.y
        touch.current = null
        if (Math.abs(dx) > SWIPE && Math.abs(dx) > 2 * Math.abs(dy)) go(dx < 0 ? 1 : -1)
      }}
    >
      {/* Above the slide, so the buttons stay put however long the points are. */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2 sm:gap-3">
          <Button variant="outline" aria-disabled={at === 0} className={step} onClick={() => go(-1)}>
            <ArrowLeft aria-hidden="true" /> Previous
          </Button>
          <span role="status" className="min-w-16 text-center font-medium tabular-nums">
            {at + 1} of {slides.length}
          </span>
          <Button aria-disabled={at === last} className={step} onClick={() => go(1)}>
            Next <ArrowRight aria-hidden="true" />
          </Button>
        </div>
        <div className="flex items-center gap-2">
          {document.fullscreenEnabled && (
            <Button
              variant="outline"
              className={TAP}
              onClick={() => {
                const change = full ? document.exitFullscreen() : deckRef.current?.requestFullscreen()
                // Refused: nothing changes, and the slides go on working as they are.
                change?.catch(() => {})
              }}
            >
              {full ? <Minimize aria-hidden="true" /> : <Maximize aria-hidden="true" />}
              {full ? "Leave full screen" : "Full screen"}
            </Button>
          )}
          {!full && (
            <Button asChild variant="outline" className={TAP}>
              <a href={printHref} target="_blank" rel="noopener">
                <Printer aria-hidden="true" /> Save as PDF
              </a>
            </Button>
          )}
        </div>
      </div>

      {slides.map(
        (slide, i) =>
          // The ones beside it are there but hidden, so their pictures are ready. No others load.
          Math.abs(i - at) <= 1 && (
            <SlideView
              key={`${i} ${slide.kind === "picture" ? slide.pictureUrl : ""}`}
              slide={slide}
              hidden={i !== at}
              full={full}
            />
          ),
      )}
    </div>
  )
}

function SlideView({ slide, hidden, full }: { slide: Slide; hidden: boolean; full: boolean }) {
  const [failed, setFailed] = useState(false)
  const picture = slide.kind === "picture" && !failed ? slide.pictureUrl : null
  return (
    <div hidden={hidden} className={cn("flex flex-col gap-4", full && "min-h-0 flex-1")}>
      {slide.kind === "title" ? (
        <div
          className={cn(
            "flex min-h-72 flex-col items-center justify-center gap-3 rounded-lg bg-primary px-6 py-12 text-center text-white",
            full && "flex-1",
          )}
        >
          <h3 className="text-2xl font-semibold text-white wrap-anywhere sm:text-3xl">{slide.module}</h3>
          <p>
            {slide.slides} {slide.slides === 1 ? "slide" : "slides"}
          </p>
        </div>
      ) : (
        <>
          <p className="text-muted-foreground wrap-anywhere">{slide.module}</p>
          {picture && (
            // One height for every slide, so nothing jumps when a picture loads. Any shape fits inside, uncropped.
            <div
              className={cn(
                "flex items-center justify-center rounded-lg bg-surface",
                full ? "min-h-40 flex-1" : "aspect-[4/3] sm:aspect-auto sm:h-[60dvh]",
              )}
            >
              {/* eslint-disable-next-line @next/next/no-img-element -- our route redirects to a signed address; next/image would cache it */}
              <img
                src={picture}
                alt=""
                // It can fail before React is listening, so look once on mount too.
                ref={(img) => {
                  if (img?.complete && img.naturalWidth === 0) setFailed(true)
                }}
                onError={() => setFailed(true)}
                className="max-h-full max-w-full rounded-md border border-border"
              />
            </div>
          )}
          <div
            className={cn(
              "mx-auto w-full max-w-3xl space-y-3 wrap-anywhere",
              full && (picture ? "max-h-[35vh] overflow-y-auto" : "min-h-0 overflow-y-auto"),
            )}
          >
            {slide.kind === "words" && <h3 className="text-lg font-semibold text-primary">Also in this module</h3>}
            {/* Safari stops calling a list without bullets a list, unless told. */}
            <ul role="list" className="space-y-3 text-base">
              {slide.kind === "picture"
                ? slide.points.map((text, i) => <li key={i}>{text}</li>)
                : slide.points.map((point, i) => (
                    <li key={i} className="space-y-1">
                      <p>{point.text}</p>
                      <SourceLinks sources={point.sources} />
                    </li>
                  ))}
            </ul>
            {slide.kind === "picture" && <SourceLinks sources={slide.sources} />}
          </div>
        </>
      )}
    </div>
  )
}
