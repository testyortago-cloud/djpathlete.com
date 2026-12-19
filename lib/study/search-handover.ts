// lib/study/search-handover.ts — his words on their way from the Study page to the search page, and back again after he
// opened a result: in this tab's storage, and never in an address, for the reason in outline-handover.ts. Only his words
// and what he opened, never the results: the business or the person can be another one by then.
const KEY = "djp-study-search"

export const SEARCH_PAGE = "/admin/study/search"

/** `opened` is the id of a result. */
export interface KeptSearch {
  words: string
  opened?: string
}

export function keepSearch(search: KeptSearch): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(search))
  } catch {
    // The browser does not let us keep it. Then the search page opens with an empty box, and not with older words.
    try {
      sessionStorage.removeItem(KEY)
    } catch {
      // It keeps nothing at all.
    }
  }
}

export function keptSearch(): KeptSearch | null {
  try {
    const kept: KeptSearch | null = JSON.parse(sessionStorage.getItem(KEY) ?? "null")
    return typeof kept?.words === "string" ? kept : null
  } catch {
    return null
  }
}
