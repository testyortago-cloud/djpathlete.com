// lib/study/outline-handover.ts — an outline's way from the gap list to the blog writer: in this tab's storage, and
// never in an address. The Google tags on every page send the address, and the outline may say whom a question is about.
const KEY = "djp-study-outline"

/** Only the mark in it tells the page to look for an outline. */
export const BLOG_WRITER_WITH_OUTLINE = "/admin/blog/new?outline=study"

/** False when the browser does not let us keep it. */
export function keepOutline(outline: string): boolean {
  try {
    sessionStorage.setItem(KEY, outline)
    return true
  } catch {
    return false
  }
}

/** It stays there, so that a reload shows it again. */
export function keptOutline(): string | undefined {
  try {
    return sessionStorage.getItem(KEY) ?? undefined
  } catch {
    return undefined
  }
}
