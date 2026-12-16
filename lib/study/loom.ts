// lib/study/loom.ts — pointing at a moment in a Loom. The source viewer links each transcript line here, and
// answers (P3) will cite passages with the same helpers: "Loom · 4:10", opening the Loom at that second.

const LOOM_HOSTS = new Set(["loom.com", "www.loom.com"])

/**
 * The Loom opened at `seconds`, or null when the stored url is not a Loom link. Keeps the stored host, drops any
 * query or fragment. An /embed/ link (the upload route accepts both) is cited as the /share/ page of the same id.
 */
export function loomAtUrl(sourceUrl: string | null | undefined, seconds: number): string | null {
  let u: URL
  try {
    u = new URL(sourceUrl ?? "")
  } catch {
    return null
  }
  const id = /^\/(?:share|embed)\/([A-Za-z0-9_-]+)\/?$/.exec(u.pathname)?.[1]
  if (u.protocol !== "https:" || !LOOM_HOSTS.has(u.hostname) || !id) return null
  return `https://${u.hostname}/share/${id}?t=${Math.max(0, Math.floor(seconds))}`
}

/** 250 → "4:10"; 3723 → "1:02:03". */
export function formatLoomTime(seconds: number): string {
  const s = Math.max(0, Math.floor(seconds))
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const ss = String(s % 60).padStart(2, "0")
  return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`
}

export const loomCitationLabel = (seconds: number) => `Loom · ${formatLoomTime(seconds)}`
