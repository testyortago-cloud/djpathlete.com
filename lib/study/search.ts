// lib/study/search.ts — what a search of the courses shows: which of the found passages, the order of the courses, and
// the words of each with his own marked. The finding is findPassages in ask.ts.
import type { StudyChunkMatch } from "@/lib/db/study-chunks"
import type { StudySource } from "@/lib/db/study-outputs"
import type { FoundPassages } from "@/lib/study/ask"
import { toSource, type OverviewSource } from "@/lib/study/overview-view"

export const SEARCH_MIN = 2
export const SEARCH_MAX = 200

/**
 * A passage this near is shown whatever words are in it. Measured (P8.2, 19 December 2026, 16 searches of four
 * courses): the right page for something half remembered was at 0.41 and up, and the nearest one for something that no
 * course has at 0.29 to 0.39. One misspelt word by itself can be too far off: the two tried were at 0.69 and 0.33.
 * There is no clean gap: of the 13 searches after those, a right page was at 0.32 and one for nothing at 0.46.
 */
export const NEAR_ENOUGH = 0.4
const MOST_PER_COURSE = 5
/** Of the words of a result, in characters. */
const ABOUT = 240

export type MarkedText = { text: string; marked: boolean }[]
/** `id` is the passage's. */
/** `missing`: his words that are not in it, as he typed them (audit S1). */
export type SearchResult = Omit<OverviewSource, "href"> & {
  id: string
  href: string
  words: MarkedText
  missing: string[]
}
export interface CourseResults {
  id: string
  title: string
  results: SearchResult[]
}
/** What the search route answers. */
export interface SearchAnswer {
  /** The best first. */
  courses: CourseResults[]
  /** Files that were not searched, because they have not been read. */
  unreadFiles: number
}

/** Say nothing about what he is looking for. The database's search has nearly the same list, for the same reason. */
const SMALL = new Set(
  `a about above after again against all am an and any are aren as at be because been before being below between both but
  by can did didn do does doesn doing don down during each few for from further had has have having he her here hers
  herself him himself his how if in into is isn it its itself just ll many me more most much my myself no nor not now of
  off on once only or other our ours ourselves out over own re same she should so some such than that the their theirs
  them themselves then there these they this those through to too under until up ups ve very was wasn we were what when
  where which while who whom why will with won you your yours yourself yourselves`.split(/\s+/),
)

const WORD = /[\p{L}\p{N}]+/gu

/** The same for "wing", "wings" and "winging", and for "injury" and "injuries". It need not be a word. */
// ponytail: English endings by rule, so some words a coach uses are taken for another one: "roll" finds "role", and
// "lat" finds "late". A real stemmer if he ever misses something by it; the English one of the database does not join
// the words of a part below either.
const stem = (word: string) =>
  word
    .replace(/^(.{3,}?)(?:ings?|(?<!e)ed|es|s|e)$/, "$1")
    // Only letters: 100 is not 10, and T11 is not T1.
    .replace(/(\p{L})\1$/u, "$1")
    .replace(/y$/, "i")

/**
 * Words for one part of the body that no rule about endings joins: each line is one word to him. With the plurals that
 * the database's own word search keeps apart too, and "spines", which `stem` would make "spin".
 */
const PARTS = [
  "scapula scapular",
  "humerus humeri humeral",
  "ulna ulnar",
  "labrum labra labral",
  "thorax thoracic",
  "spine spines spinal",
  "radius radii radial",
].map((forms) => forms.split(" "))
const PART_OF = new Map(PARTS.flatMap((forms) => forms.map((form) => [form, forms] as const)))
/** All the forms of a word in PARTS, also of its other plurals ("scapulae"). */
const formsOf = (lower: string) => PART_OF.get(lower) ?? PART_OF.get(stem(lower))

/**
 * His words for the database's own word search, which takes "scapula" and "scapular" for two words: with one form, all.
 * Without it a passage with another one is found only when it is among the nearest 40 of its course.
 */
export const withAllForms = (words: string) =>
  words.replace(WORD, (word) => formsOf(word.toLowerCase())?.join(" ") ?? word)

/** Null for a word that does not count: a small one, or one of a single letter or number. */
function keyOf(word: string): string | null {
  const lower = word.toLowerCase()
  return lower.length < 2 || SMALL.has(lower) ? null : (formsOf(lower)?.[0] ?? stem(lower))
}

interface Hit {
  key: string
  from: number
  to: number
}
/** The different words of his that count. */
const keysOf = (words: string) => new Set((words.match(WORD) ?? []).flatMap((word) => keyOf(word) ?? []))

/** Where they are in a text. */
const hitsIn = (text: string, his: ReadonlySet<string>): Hit[] =>
  [...text.matchAll(WORD)].flatMap(({ 0: word, index: from }) => {
    const key = keyOf(word)
    return key !== null && his.has(key) ? [{ key, from, to: from + word.length }] : []
  })

/** How many different words of his are in them. */
const different = (hits: Hit[]) => new Set(hits.map((h) => h.key)).size

/** His words that count, each as he first typed it. */
function typedWords(words: string): Map<string, string> {
  const typed = new Map<string, string>()
  for (const word of words.match(WORD) ?? []) {
    const key = keyOf(word)
    if (key !== null && !typed.has(key)) typed.set(key, word)
  }
  return typed
}

/** His words that are not in a text, as he typed them: "zebra stripes" in a passage about stripes is ["zebra"]. */
export function missingWords(text: string, words: string): string[] {
  const typed = typedWords(words)
  const there = new Set(hitsIn(text, new Set(typed.keys())).map((h) => h.key))
  return [...typed].filter(([key]) => !there.has(key)).map(([, word]) => word)
}

/** The page or the moment a passage is on. A part of a document has neither, so it is a place of its own. */
const placeOf = ({ id, file_id, page_number, start_seconds }: StudyChunkMatch) =>
  page_number === null && start_seconds === null
    ? id
    : `${file_id} ${page_number} ${start_seconds && Math.floor(start_seconds)}`

/**
 * Of every course its best passages, one for a place: from its own list, because a big course can keep a small one out
 * of the list of all together. The courses in the order of that one, and those that are not in it by how near they are.
 *
 * A passage is shown when it is near, or when at least half of his different words are in it. With one of them enough,
 * a search for when someone can run again after ACL surgery, which is in no course, gave 13 places (measured): pictures
 * were described with one everyday word of it.
 */
export function pickResults({ together, apart }: FoundPassages, words: string): StudyChunkMatch[][] {
  const his = keysOf(words)
  // ponytail: every word counts the same, so a long phrase with one rare word that matters finds nothing when its page
  // is not near. Let a rare word weigh more if he misses things by it.
  const hasHalf = (text: string) => his.size > 0 && different(hitsIn(text, his)) >= his.size / 2
  const hasAll = (p: StudyChunkMatch) => his.size > 0 && different(hitsIn(p.text, his)) === his.size
  // Written so that a passage whose similarity is missing counts as near.
  const matches = (p: StudyChunkMatch) => !(p.similarity < NEAR_ENOUGH) || hasHalf(p.text)
  const rank = (own: StudyChunkMatch[]) => {
    const best = together.findIndex((p) => p.course_id === own[0].course_id && matches(p))
    return best < 0 ? together.length : best
  }
  const nearest = (own: StudyChunkMatch[]) => Math.max(...own.map((p) => p.similarity))
  return (
    (apart.length ? apart : [together])
      .map((own) => {
        // Those with every word of his first (audit S1: "zebra stripes" showed only "stripes"), before one-a-place and
        // the limit, so that neither keeps one out. Otherwise in the order they were found in.
        const shown = own.filter(matches)
        const places = new Map<string, StudyChunkMatch>()
        for (const p of [...shown.filter(hasAll), ...shown.filter((p) => !hasAll(p))])
          if (!places.has(placeOf(p))) places.set(placeOf(p), p)
        return [...places.values()].slice(0, MOST_PER_COURSE)
      })
      .filter((own) => own.length > 0)
      // A course's first passage has every word when any of its passages does.
      .sort((a, b) => Number(hasAll(b[0])) - Number(hasAll(a[0])) || rank(a) - rank(b) || nearest(b) - nearest(a))
  )
}

/**
 * What the reader of a picture puts above the words it read, in nearly all of its wordings. The slide does not say it.
 * It goes on over a line break only after a comma: the next line is the slide's.
 */
const READERS_LABEL = /(?<!\bno )(?:the only |transcription of )?\bvisible text\b(?:, *\n|[^:.\n]){0,80}:/gi

/** A passage on one line, with his words marked. Of a long one the part where most of his different words are. */
export function excerpt(passage: string, words: string): MarkedText {
  const text = passage.replace(READERS_LABEL, " ").replace(/\s+/g, " ").trim()
  const hits = hitsIn(text, keysOf(words))
  let best: { count: number; from: number; to: number } = { count: 0, from: 0, to: ABOUT }
  for (const [i, { from }] of hits.entries()) {
    const there = hits.slice(i).filter((h) => h.to <= from + ABOUT)
    const count = different(there)
    if (count > best.count) best = { count, from, to: there.at(-1)!.to }
  }
  // As much before them as after them, unless the text begins or ends there. Then outwards to whole words.
  const from = Math.max(0, Math.min((best.from + best.to - ABOUT) / 2, text.length - ABOUT))
  const start = text.lastIndexOf(" ", from) + 1
  const space = text.indexOf(" ", from + ABOUT)
  const end = space < 0 ? text.length : space

  const parts: MarkedText = []
  const add = (part: string, marked: boolean) => void (part && parts.push({ text: part, marked }))
  let at = start
  if (start > 0) add("…", false)
  for (const { from, to } of hits.filter((h) => h.from >= start && h.to <= end)) {
    add(text.slice(at, from), false)
    add(text.slice(from, to), true)
    at = to
  }
  add(text.slice(at, end) + (end < text.length ? "…" : ""), false)
  return parts
}

/** What the browser gets of them: no similarity, no score, and not where a picture is stored. */
export function toCourseResults(
  picked: StudyChunkMatch[][],
  courses: { id: string; title: string }[],
  sources: ReadonlyMap<string, StudySource>,
  words: string,
): CourseResults[] {
  return picked.flatMap((own) => {
    const course = courses.find((c) => c.id === own[0].course_id)
    const results = own.flatMap((p) => {
      const { href, ...source } = toSource(sources.get(p.id))
      // Its file was deleted just now.
      return href === null
        ? []
        : [{ id: p.id, ...source, href, words: excerpt(p.text, words), missing: missingWords(p.text, words) }]
    })
    return course && results.length > 0 ? [{ id: course.id, title: course.title, results }] : []
  })
}
