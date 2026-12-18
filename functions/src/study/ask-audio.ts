// functions/src/study/ask-audio.ts — one request to OpenRouter's sound addresses (speech to text, text to speech), which
// its chat client does not cover.
import { OPENROUTER_BASE_URL } from "../ai/openrouter.js"

const ATTEMPTS = 2

export function openRouterKey(): string {
  const key = process.env.OPENROUTER_API_KEY
  if (!key) throw new Error("OPENROUTER_API_KEY is not set")
  return key
}

/** One try that gave nothing, for working out what it cost. Not the error itself: tries stopped together share one. */
export interface FailedTry {
  /** OpenRouter's name for the request, under which its bill is found. Null when not even the headers came. */
  generationId: string | null
  /** OpenRouter said no, so nothing was made. */
  refused: boolean
}

/** `what` names the request in errors and the log. `read` takes the answer in; failing at that counts as a failed try. */
export async function askAudio<T>(
  what: string,
  path: string,
  body: Record<string, unknown>,
  read: (res: Response) => Promise<T>,
  {
    signal,
    timeoutMs,
    onSend,
    onFail,
  }: { signal: AbortSignal; timeoutMs: number; onSend?: () => void; onFail?: (failed: FailedTry) => void },
): Promise<T> {
  const headers = { Authorization: `Bearer ${openRouterKey()}`, "Content-Type": "application/json" }
  const sent = JSON.stringify(body)
  for (let attempt = 1; ; attempt++) {
    let failure: Error
    const failed: FailedTry = { generationId: null, refused: false }
    signal.throwIfAborted()
    onSend?.()
    try {
      const res = await fetch(`${OPENROUTER_BASE_URL}${path}`, {
        method: "POST",
        headers,
        body: sent,
        signal: AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]),
      })
      // Before the body, which can break off.
      failed.generationId = res.headers.get("x-generation-id")
      failed.refused = !res.ok
      if (res.ok) return await read(res)
      const detail = (await res.text().catch(() => "")).slice(0, 500)
      // `status` is what studyFailureReason looks at: 402 is the empty balance.
      failure = Object.assign(new Error(`${what} answered ${res.status}: ${detail}`), { status: res.status })
      if (res.status < 500 && res.status !== 429) attempt = ATTEMPTS
    } catch (err) {
      failure = err as Error
    }
    onFail?.(failed)
    if (attempt >= ATTEMPTS || signal.aborted) throw failure
    // One more try, so a blip on piece 20 does not throw away the 19 already paid for.
    console.warn(`[study] ${what} failed once, trying again`, failure.message)
  }
}
