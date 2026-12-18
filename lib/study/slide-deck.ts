// lib/study/slide-deck.ts — a finished overview as a deck: the course's own pictures, each with the points made from it.
// Pure, and drawn afresh each time, so the deck always matches the overview.
import type { OverviewSource, OverviewView } from "@/lib/study/overview-view"

type Finished = NonNullable<OverviewView["finished"]>
type Point = Finished["modules"][number]["sections"][number]["lines"][number]

export type Slide =
  /** Opens a module. `slides` is how many follow it in this module. */
  | { kind: "title"; module: string; slides: number }
  /** `sources` is where the picture is from: more than one only when one video picture covers several moments. */
  | { kind: "picture"; module: string; pictureUrl: string; sources: OverviewSource[]; points: string[] }
  /** Points with no picture. */
  | { kind: "words"; module: string; points: Point[] }

const WORDS_PER_SLIDE = 5

/** The whole-course summary is left out: its points repeat the modules' pictures. A module with no points has no slides. */
export function toSlideDeck(finished: Pick<Finished, "modules">): Slide[] {
  return finished.modules.flatMap(({ title: module, sections }) => {
    const pictures = new Map<string, Extract<Slide, { kind: "picture" }>>()
    const wordsOnly: Point[] = []
    for (const point of sections.flatMap((s) => s.lines)) {
      // The same picture the overview shows beside the point.
      const source = point.sources.find((s) => s.pictureUrl)
      if (!source?.pictureUrl) {
        wordsOnly.push(point)
        continue
      }
      const { pictureUrl } = source
      const slide = pictures.get(pictureUrl) ?? { kind: "picture", module, pictureUrl, sources: [], points: [] }
      pictures.set(pictureUrl, slide)
      slide.points.push(point.text)
      if (!slide.sources.some((s) => s.label === source.label && s.href === source.href)) slide.sources.push(source)
    }
    const slides: Slide[] = [...pictures.values()]
    for (let i = 0; i < wordsOnly.length; i += WORDS_PER_SLIDE) {
      slides.push({ kind: "words", module, points: wordsOnly.slice(i, i + WORDS_PER_SLIDE) })
    }
    return slides.length ? [{ kind: "title", module, slides: slides.length }, ...slides] : []
  })
}
