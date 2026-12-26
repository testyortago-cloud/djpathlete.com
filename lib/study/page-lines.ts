// lib/study/page-lines.ts — the words of a PDF page, as the source viewer shows them. A PDF keeps every line of a slide
// apart, and often a bullet on a line of its own. Only for showing: what is stored, searched and cited stays as it was read.

/** Signs that start a point: a bullet of any kind, also the private-use ones PowerPoint's fonts leave behind. */
const BULLET = "[\\p{So}\\p{Co}•‣]\\uFE0F?"
/** These start one only with a space after them. Word's second-level bullet is read as the letter "o". */
const MARK = "(?:[–—−·*o-]|\\(?(?:\\d{1,2}|[a-z])[.)])"
const STARTS_POINT = new RegExp(`^(?:${BULLET}|${MARK}\\s)`, "u")
const SIGN_ALONE = new RegExp(`^(?:${BULLET}|${MARK})$`, "u")
const SENTENCE_ENDS = /[.?!:]["”’)]*$/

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
    const before = ends[i - 1]
    if (last !== undefined && goesOn(last, line, spaceTells && before.space && before.full, gap)) {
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

function goesOn(last: string, line: string, wrapped: boolean, gap: boolean): boolean {
  if (SIGN_ALONE.test(line) || STARTS_POINT.test(line)) return false
  if (SIGN_ALONE.test(last)) return true
  const small = /^[\p{Ll}(]/u.test(line)
  const ended = SENTENCE_ENDS.test(last)
  return wrapped ? small || !gap || !ended : small && !ended
}
