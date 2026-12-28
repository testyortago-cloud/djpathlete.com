// lib/study/overview-changes.ts — is a finished write-up older than the course's files? Compared when the page loads,
// never stored, so nothing has to remember to mark it.

/** The modules of a finished write-up: any kind that keeps a source_hash per module. */
type Written = { module_id: string | null; title: string; source_hash: string }[]

export interface OverviewChange {
  /** "new": there is something to read in it now, and the write-up does not have it. "gone": the other way round. */
  change: "changed" | "new" | "gone"
  /**
   * The module's name now; for a deleted module, its name in the write-up. Files in no module: "Other files", or the
   * course's name when it has no modules.
   */
  title: string
}

/**
 * What is different in the course (`now`, from groupPassages) since `written` was made; empty when nothing is. Only the
 * hashes count, so a renamed module, or modules in another order, are no change.
 */
export function overviewChanges(
  written: Written,
  now: { module_id: string | null; source_hash: string }[],
  modules: { id: string; title: string }[],
  courseTitle: string,
): OverviewChange[] {
  const loose = modules.length ? "Other files" : courseTitle
  const titleOf = (id: string | null, before = "") =>
    id === null ? loose : (modules.find((m) => m.id === id)?.title ?? before)
  return [
    ...now.flatMap(({ module_id, source_hash }): OverviewChange[] => {
      const before = written.find((m) => m.module_id === module_id)
      if (before?.source_hash === source_hash) return []
      return [{ change: before ? "changed" : "new", title: titleOf(module_id) }]
    }),
    ...written
      .filter((m) => !now.some((p) => p.module_id === m.module_id))
      .map((m): OverviewChange => ({ change: "gone", title: titleOf(m.module_id, m.title) })),
  ]
}
