// scripts/lib/study-reading-cost.ts — the pure half of scripts/study-reading-cost.ts: what one pages.json says a file
// cost, and the totals per course, per business and overall. No imports from functions/, so it type-checks anywhere.

export type CostCourse = { id: string; business_id: string; title: string }
export type CostFile = { id: string; course_id: string; original_name: string; status: string }

export type ReadingCost = {
  courses: {
    title: string
    businessId: string
    usd: number
    files: { name: string; status: string; usd: number | null }[]
  }[]
  totalUsd: number
  withoutFigure: number
}

const amount = (v: unknown): number | null => (typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : null)

/**
 * Reading (`costUsd`) plus cutting into passages (`indexCostUsd`, absent on a file read before passages existed).
 * Null when pages.json carries no reading figure at all.
 */
export function costOfPages(json: unknown): number | null {
  if (!json || typeof json !== "object") return null
  const { costUsd, indexCostUsd } = json as Record<string, unknown>
  const read = amount(costUsd)
  return read === null ? null : read + (amount(indexCostUsd) ?? 0)
}

export function totalReadingCost(
  courses: CostCourse[],
  files: CostFile[],
  costs: Map<string, number | null>,
): ReadingCost {
  let totalUsd = 0
  let withoutFigure = 0
  const out = courses.map((c) => {
    const own = files
      .filter((f) => f.course_id === c.id)
      .map((f) => ({ name: f.original_name, status: f.status, usd: costs.get(f.id) ?? null }))
    const usd = own.reduce((sum, f) => sum + (f.usd ?? 0), 0)
    totalUsd += usd
    withoutFigure += own.filter((f) => f.usd === null).length
    return { title: c.title, businessId: c.business_id, usd, files: own }
  })
  return { courses: out, totalUsd, withoutFigure }
}

const usd = (n: number) => `$${n.toFixed(4)}`

export function reportLines({ courses, totalUsd, withoutFigure }: ReadingCost): string[] {
  const lines: string[] = []
  let business: string | null = null
  for (const c of courses) {
    if (c.businessId !== business) lines.push(`Business ${(business = c.businessId)}`)
    lines.push(`  ${c.title}  ${usd(c.usd)}`)
    for (const f of c.files) lines.push(`    ${f.name}  ${f.usd === null ? `no figure (${f.status})` : usd(f.usd)}`)
  }
  const fileCount = courses.reduce((n, c) => n + c.files.length, 0)
  return [
    ...lines,
    "",
    `Total  ${usd(totalUsd)} across ${fileCount} files, ${withoutFigure} with no figure`,
    "Counts each file's latest reading only. A re-read replaces the figure, and a failed attempt leaves none.",
  ]
}
