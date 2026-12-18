// functions/src/study/loom-transcript.ts — a transcript copied from Loom's transcript panel becomes timed segments.
// Pure: no I/O. Two layouts: each time alone on its line with the words below it, or each time at the start of its
// line with the words after it. A time that is only part of what is being said ("10:30 session") must not become a
// segment: it would cite the wrong moment, and every real time below it would be lost.

export interface LoomSegment {
  /** Seconds from the start of the video. */
  start: number
  text: string
}

// m:ss, mm:ss or h:mm:ss at the start of a line, then optionally the words.
const TIME = /^(?:(\d{1,2}):)?(\d{1,2}):(\d{2})(?:\s+(.*))?$/

function readTime(line: string): { seconds: number; rest: string } | null {
  const m = TIME.exec(line)
  if (!m) return null
  const [, h, mm, ss, rest] = m
  if (Number(ss) > 59 || (h !== undefined && Number(mm) > 59)) return null
  return { seconds: Number(h ?? 0) * 3600 + Number(mm) * 60 + Number(ss), rest: (rest ?? "").trim() }
}

/**
 * Which times are real: the longest run that never goes backwards. One that jumps ahead drops out because the times
 * after it go back below it, and one that goes backwards among rising ones drops out too. On a tie the earlier time
 * is kept.
 */
function keepRising(seconds: number[]): boolean[] {
  // From the end: length[i] is the longest such run starting at i; heads[k] is the latest time a run of k + 1 can
  // start at, so heads never rises.
  const length: number[] = new Array(seconds.length)
  const heads: number[] = []
  for (let i = seconds.length - 1; i >= 0; i--) {
    let lo = 0
    let hi = heads.length
    while (lo < hi) {
      const mid = (lo + hi) >> 1
      if (heads[mid] >= seconds[i]) lo = mid + 1
      else hi = mid
    }
    heads[lo] = seconds[i]
    length[i] = lo + 1
  }
  let need = heads.length
  let last = 0
  return seconds.map((s, i) => {
    if (length[i] !== need || s < last) return false
    need--
    last = s
    return true
  })
}

export function parseLoomTranscript(text: string): LoomSegment[] {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((line) => ({ line, time: readTime(line) }))

  // One layout per paste: once any time stands alone on its line, a time in front of words is part of the words.
  const standalone = lines.some((l) => l.time && !l.time.rest)
  const candidates = lines.filter((l) => l.time && (!standalone || !l.time.rest))
  const rising = keepRising(candidates.map((l) => l.time!.seconds))
  const real = new Set(candidates.filter((_, i) => rising[i]))

  const segments: { start: number; lines: string[] }[] = []
  for (const l of lines) {
    if (l.time && real.has(l)) segments.push({ start: l.time.seconds, lines: l.time.rest ? [l.time.rest] : [] })
    // Lines before the first time are Loom's header (the title, "Transcript"): dropped.
    else segments.at(-1)?.lines.push(l.line)
  }
  return segments.filter((s) => s.lines.length).map((s) => ({ start: s.start, text: s.lines.join(" ") }))
}
