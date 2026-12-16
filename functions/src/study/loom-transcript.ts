// functions/src/study/loom-transcript.ts — a transcript copied from Loom's transcript panel becomes timed segments.
// Pure: no I/O. Loom puts each time either alone on a line (the words follow) or at the start of the line.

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

export function parseLoomTranscript(text: string): LoomSegment[] {
  const segments: LoomSegment[] = []
  let current: { start: number; lines: string[] } | null = null
  const flush = () => {
    const body = current?.lines.join(" ").trim()
    if (current && body) segments.push({ start: current.start, text: body })
  }
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line) continue
    const time = readTime(line)
    // A time earlier than the one before is part of what is being said ("go back to 0:30"), not a new segment.
    if (time && (!current || time.seconds >= current.start)) {
      flush()
      current = { start: time.seconds, lines: time.rest ? [time.rest] : [] }
    } else if (current) {
      current.lines.push(line)
    }
    // Lines before the first time are Loom's header (the title, "Transcript"): dropped.
  }
  flush()
  return segments
}
