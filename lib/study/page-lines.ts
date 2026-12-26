// lib/study/page-lines.ts — the words of a PDF page, as the source viewer shows them. A PDF keeps every line of a slide
// apart, and often a bullet on a line of its own. Only for showing: what is stored, searched and cited stays as it was read.

/** Signs that start a point: a bullet of any kind, also the private-use ones PowerPoint's fonts leave behind. */
const SIGN = "[\\p{So}\\p{Co}•‣]\\uFE0F?"
const STARTS_POINT = new RegExp(`^(?:${SIGN}|[–—*-]\\s|\\d{1,2}[.)]\\s)`, "u")
const SIGN_ALONE = new RegExp(`^(?:${SIGN}|[–—*-]|\\d{1,2}[.)])$`, "u")
const SENTENCE_ENDS = /[.?!:]["”’)]*$/

/**
 * Puts a bullet on the line of its words, and the lines of one sentence in one line. A line that wrapped on the slide
 * still has a space at its end, which a title does not, so a title is not run into the text under it.
 */
export function joinPageLines(text: string): string {
  const out: string[] = []
  let wrapped = false
  let gap = false
  for (const raw of text.split("\n")) {
    const line = raw.trim()
    if (!line) {
      gap = true
      continue
    }
    const last = out.at(-1)
    if (last !== undefined && goesOn(last, line, wrapped, gap)) out[out.length - 1] = `${last} ${line}`
    else {
      if (last !== undefined && gap) out.push("")
      out.push(line)
    }
    wrapped = raw !== raw.trimEnd()
    gap = false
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
