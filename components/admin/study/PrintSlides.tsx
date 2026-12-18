"use client"

// components/admin/study/PrintSlides.tsx — the deck on paper, one slide per landscape page. The print box opens by itself
// once every picture is in.
import { useEffect, useRef, useState } from "react"
import { Printer } from "lucide-react"
import { Button } from "@/components/ui/button"
import type { Slide } from "@/lib/study/slide-deck"
import { cn } from "@/lib/utils"

// What both A4 (297 x 210 mm) and US Letter (279 x 216 mm) have room for inside the 7 mm margin. In mm, so a slide is
// the same on the screen, where its words are fitted, as on paper.
const PAGE = "@page { size: landscape; margin: 7mm }"
const SLIDE =
  "mx-auto flex h-[194mm] w-[264mm] flex-col gap-[5mm] text-black break-after-page break-inside-avoid last:break-after-auto"

const LARGEST_PT = 13
const SMALLEST_PT = 5

/** Words a slide has no room for get smaller until they fit. The picture has already given way, down to its least height. */
function fitWords(slide: HTMLElement) {
  for (let pt = LARGEST_PT; pt >= SMALLEST_PT; pt -= 0.5) {
    slide.style.fontSize = `${pt}pt`
    if (slide.scrollHeight <= slide.clientHeight) return
  }
}

/** Loaded, or failed: either way there is nothing more to wait for. */
const settled = (img: HTMLImageElement) =>
  img.complete
    ? Promise.resolve()
    : new Promise<void>((done) => {
        img.addEventListener("load", () => done(), { once: true })
        img.addEventListener("error", () => done(), { once: true })
      })

export function PrintSlides({ slides }: { slides: Slide[] }) {
  const deck = useRef<HTMLDivElement>(null)
  const [ready, setReady] = useState(false)

  useEffect(() => {
    let gone = false
    const pictures = [...deck.current!.querySelectorAll("img")].map(settled)
    void (async () => {
      await document.fonts?.ready // the words are measured in their own font
      if (gone) return
      for (const slide of deck.current!.children) fitWords(slide as HTMLElement)
      await Promise.all(pictures)
      if (!gone) setReady(true)
    })()
    return () => {
      gone = true
    }
  }, [])

  // After the render that says so, so that a picture that failed is off the page by then.
  useEffect(() => {
    if (ready) window.print()
  }, [ready])

  return (
    <div>
      <style>{PAGE}</style>
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3 print:hidden">
        <p role="status" className="text-sm text-muted-foreground">
          {ready
            ? "If the print box did not open, press the button. Choose “Save as PDF” in it, and “Landscape” if it asks."
            : "Getting the pictures ready. The print box opens by itself."}
        </p>
        <Button onClick={() => window.print()}>
          <Printer aria-hidden="true" /> Print or save as PDF
        </Button>
      </div>
      <div className="overflow-x-auto print:overflow-visible">
        <div ref={deck} className="print-document space-y-6 print:space-y-0">
          {slides.map((slide, i) => (
            <PrintSlide key={i} slide={slide} place={`${i + 1} of ${slides.length}`} />
          ))}
        </div>
      </div>
    </div>
  )
}

function PrintSlide({ slide, place }: { slide: Slide; place: string }) {
  const [failed, setFailed] = useState(false)
  // Sizes inside are in em, so that fitWords moves them all at once.
  return (
    <section aria-label={place} className={cn(SLIDE, "bg-white")}>
      {slide.kind === "title" ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-[0.5em] text-center">
          <h2 className="text-[2.4em] leading-tight font-semibold wrap-anywhere">{slide.module}</h2>
          <p className="text-[1.2em]">
            {slide.slides} {slide.slides === 1 ? "slide" : "slides"}
          </p>
        </div>
      ) : (
        <>
          {slide.kind === "picture" && !failed && (
            // Takes what the words leave. Its least height is only there so that long words shrink before it disappears.
            <div className="flex min-h-[60mm] flex-1 basis-0 items-center justify-center">
              {/* eslint-disable-next-line @next/next/no-img-element -- our route redirects to a signed address; next/image would cache it */}
              <img
                src={slide.pictureUrl}
                alt=""
                ref={(img) => {
                  if (img?.complete && img.naturalWidth === 0) setFailed(true)
                }}
                onError={() => setFailed(true)}
                className="max-h-full max-w-full"
              />
            </div>
          )}
          <div className="shrink-0 space-y-[0.5em] leading-snug wrap-anywhere">
            {slide.kind === "words" && <h2 className="text-[1.6em] font-semibold">Also in this module</h2>}
            <ul role="list" className="space-y-[0.5em]">
              {slide.kind === "picture"
                ? slide.points.map((text, i) => <li key={i}>{text}</li>)
                : slide.points.map((point, i) => (
                    <li key={i}>
                      {point.text} <Small>{point.sources.map((s) => s.label).join(" · ")}</Small>
                    </li>
                  ))}
            </ul>
            {slide.kind === "picture" && <Small>{slide.sources.map((s) => s.label).join(" · ")}</Small>}
          </div>
        </>
      )}
      <div className="mt-auto flex shrink-0 justify-between gap-[2em] text-[0.75em]">
        <span className="wrap-anywhere">{slide.kind !== "title" && slide.module}</span>
        <span className="whitespace-nowrap">{place}</span>
      </div>
    </section>
  )
}

function Small({ children }: { children: string }) {
  return <p className="text-[0.8em] text-neutral-600">{children}</p>
}
