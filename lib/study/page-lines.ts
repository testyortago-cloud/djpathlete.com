// lib/study/page-lines.ts — the words of a PDF page, as the source viewer shows them. A PDF keeps every line of a slide
// apart, and often a bullet on a line of its own. Only for showing: what is stored, searched and cited stays as it was read.

/** Signs that start a point: a bullet of any kind, also the private-use ones PowerPoint's fonts leave behind. */
const BULLET = "[\\p{So}\\p{Co}•‣]\\uFE0F?"
/** These start one only with a space after them. Word's second-level bullet is read as the letter "o". */
const MARK = "(?:[–—−·*o-]|\\(?(?:\\d{1,2}|[a-z])[.)])"
const STARTS_POINT = new RegExp(`^(?:${BULLET}|${MARK}\\s)`, "u")
const SIGN_ALONE = new RegExp(`^(?:${BULLET}|${MARK})$`, "u")
const SENTENCE_ENDS = /[.?!:]["”’)]*$/
const STARTS_SMALL = /^[\p{Ll}(]/u
/** Where a sentence is not at its end. Not "in", "up", "down", "off", "on" and "out": a cue ends in those ("ribs down"). */
const CARRY_ON =
  "a|an|and|are|as|at|be|between|by|during|for|from|if|into|is|it|of|or|than|that|the|their|this|to|was|were|when|which|while|with|without"
const HANGS_OVER = new RegExp(`(?:[,–—/-]|\\b(?:${CARRY_ON}))$`, "i")
const GOES_ON = new RegExp(`^(?:${CARRY_ON})\\b`, "i")
/** Of a label, in words. */
const LABEL_MAX = 3

/**
 * Which lines are labels under each other ("supraspinatus", "infraspinatus", "teres minor") or the cells of a table, by
 * their place in `lines`: at least two in a row that start small, all of them short, and nothing that says it is one
 * sentence. In doubt they are, because then the page only looks as the slide does. Under a bullet alone on its line
 * they are the words of that one point. `wrapped`: the PDF says that this line goes on from the one above it.
 */
// ponytail: one label of four words or more joins all the labels of its list. It looks like the line of a paragraph in a
// PDF that keeps no spaces; the pages keep nothing else to tell them apart by.
function labelsIn(lines: string[], wrapped: (i: number) => boolean): Set<number> {
  const labels = new Set<number>()
  const isSign = (i: number) => i >= 0 && SIGN_ALONE.test(lines[i])
  const isSmall = (i: number) =>
    i < lines.length && STARTS_SMALL.test(lines[i]) && !STARTS_POINT.test(lines[i]) && !isSign(i)
  for (let from = 0; from < lines.length; from++) {
    let to = from
    while (isSmall(to)) to++
    const own = lines.slice(from, to)
    const isSentence =
      isSign(from - 1) ||
      own.some(
        (l, i) =>
          l.split(/\s+/).length > LABEL_MAX ||
          wrapped(from + i) ||
          GOES_ON.test(l) ||
          HANGS_OVER.test(lines[from + i - 1] ?? ""),
      )
    if (own.length > 1 && !isSentence && !SENTENCE_ENDS.test(own.at(-1)!)) own.forEach((_, i) => labels.add(from + i))
    from = to
  }
  return labels
}

/**
 * Puts a bullet on the line of its words, and the lines of one sentence in one line. A line that wrapped on a slide
 * still has a space at its end, which a title does not, so a title is not run into the text under it.
 */
export function joinPageLines(text: string): string {
  const all = text.split("\n")
  const lines = all.filter((l) => l.trim())
  const widest = lines.reduce((most, l) => Math.max(most, l.trim().length), 0)
  // Each line but the last: does it end in a space, and is it so long that the next word had no room?
  const ends = lines.slice(0, -1).map((l, i) => ({
    space: /\s$/.test(l),
    full: l.trim().length + 1 + lines[i + 1].trim().split(/\s/, 1)[0].length >= widest / 2,
  }))
  // Word puts a space at the end of every line, also of an empty or a short one. There it does not say that it wrapped.
  const spaceTells =
    !all.some((l) => l && !l.trim()) && !(ends.length >= 4 && ends.every((e) => e.space) && ends.some((e) => !e.full))

  const wrapped = (i: number) => spaceTells && i > 0 && ends[i - 1].space && ends[i - 1].full
  const labels = labelsIn(
    lines.map((l) => l.trim()),
    wrapped,
  )

  const out: string[] = []
  let gap = false
  let i = 0
  for (const raw of all) {
    const line = raw.trim()
    if (!line) {
      gap = true
      continue
    }
    const last = out.at(-1)
    if (last !== undefined && goesOn(last, line, wrapped(i), gap, labels.has(i))) {
      out[out.length - 1] = `${last} ${line}`
    } else {
      if (last !== undefined && gap) out.push("")
      out.push(line)
    }
    gap = false
    i++
  }
  return out.join("\n")
}

function goesOn(last: string, line: string, wrapped: boolean, gap: boolean, label: boolean): boolean {
  if (SIGN_ALONE.test(line) || STARTS_POINT.test(line)) return false
  if (SIGN_ALONE.test(last)) return true
  const small = STARTS_SMALL.test(line)
  const ended = SENTENCE_ENDS.test(last)
  return wrapped ? small || !gap || !ended : small && !ended && !label
}
