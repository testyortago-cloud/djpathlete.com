// lib/study/loom-title.ts — what Loom calls a video. Server only: Loom is asked from here, never from the page.

/** A slow answer from Loom only costs the video its title, so it is not waited on for long. */
const LOOM_TITLE_MS = 3000

/**
 * The video's title from Loom's public oEmbed answer, or null when Loom does not give one (a private or deleted
 * video, no answer in time). A pasted link has no name of its own, and a saved .webloc's name often ends "_ Loom".
 */
export async function loomVideoTitle(sourceUrl: string): Promise<string | null> {
  try {
    const res = await fetch(`https://www.loom.com/v1/oembed?url=${encodeURIComponent(sourceUrl)}`, {
      signal: AbortSignal.timeout(LOOM_TITLE_MS),
    })
    if (!res.ok) return null
    const { title } = (await res.json()) as { title?: unknown }
    return typeof title === "string" && title.trim() ? title.trim().slice(0, 200) : null
  } catch {
    return null
  }
}
