// GENERATED from functions/src/study/citations.ts by scripts/gen-study-twins.mjs: do not edit, change the original.
// functions/src/study/citations.ts — the rule every generated Study line must pass: it names at least one real
// passage, and only passages it was given. Pure: no I/O.

/**
 * `cites` are study_chunks.id values. `side_of` is only on one side of a difference between courses (a section with
 * `sides`): which difference of its section it belongs to, what that one is about, and how many sides it was written
 * with, so that one dropped since still shows.
 */
export type CitedLine = { text: string; cites: string[]; side_of?: { item: number; about: string; of: number } }

export type DropReason = "no_source" | "unknown_source" | "other_business" | "empty" | "unsupported"

export type DroppedLine = { line: CitedLine; reason: DropReason }

/**
 * `allowedChunkIds` are the passages this call was given; `businessChunkIds` are the ids known to be the business's.
 * One bad id drops the whole line: a line with an invented source is not trusted, so the bad id is never just
 * removed. Kept lines keep their order, with repeated ids collapsed.
 */
export function validateLines(
  lines: CitedLine[],
  allowedChunkIds: ReadonlySet<string>,
  businessChunkIds: ReadonlySet<string>,
): { kept: CitedLine[]; dropped: DroppedLine[] } {
  const kept: CitedLine[] = []
  const dropped: DroppedLine[] = []
  for (const line of lines) {
    const reason = faultOf(line, allowedChunkIds, businessChunkIds)
    if (reason) dropped.push({ line, reason })
    else kept.push({ ...line, cites: [...new Set(line.cites)] })
  }
  return { kept, dropped }
}

function faultOf(
  { text, cites }: CitedLine,
  allowed: ReadonlySet<string>,
  business: ReadonlySet<string>,
): DropReason | null {
  if (!cites.length) return "no_source"
  if (!text.trim()) return "empty"
  if (cites.some((id) => !business.has(id))) return "other_business"
  if (cites.some((id) => !allowed.has(id))) return "unknown_source"
  return null
}
