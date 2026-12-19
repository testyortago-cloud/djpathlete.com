// components/admin/study/study-api.ts — the one fetch helper the Study screens share. A failed call throws the
// route's own `error` text, so a toast can show it as is, with the answer's `status` and whole body (`data`) on it.
export const STUDY_API = "/api/admin/study"
export const GENERIC_ERROR = "Something went wrong. Try again."
const NO_ANSWER = "No answer came back. Check your connection, then try again."

/** There was no connection, or the answer broke off half way. A TypeError, as fetch itself gives: see retryWhileDown. */
function noAnswer(): never {
  throw new TypeError(NO_ANSWER)
}

export async function studyApi<T = unknown>(url: string, method: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  }).catch(noAnswer)
  const data = await res.json().catch(() => null)
  if (!res.ok) {
    throw Object.assign(new Error((data as { error?: string } | null)?.error ?? GENERIC_ERROR), {
      status: res.status,
      data,
    })
  }
  if (data === null && res.status !== 204) noAnswer()
  return data as T
}

export const messageOf = (err: unknown) => (err instanceof Error ? err.message : GENERIC_ERROR)
/** The HTTP status a failed call carries; undefined when there was no answer at all. */
export const statusOf = (err: unknown) => (err as { status?: number } | null)?.status

/**
 * Whether the server can be reached. Ask this before router.refresh() when the connection may be gone: a refresh that
 * gets no answer makes Next load the whole page anew, and the browser's own error page takes its place.
 *
 * OPTIONS, because public/sw.js answers a GET from its cache when there is no connection, and because Next answers it
 * without running our route. Without the cookie, which would make the sign-in last longer.
 */
export async function serverAnswers(): Promise<boolean> {
  try {
    const signal = AbortSignal.timeout(10_000)
    return (await fetch(`${STUDY_API}/ask`, { method: "OPTIONS", credentials: "omit", signal })).ok
  } catch {
    return false
  }
}

type Router = { refresh: () => void }

/**
 * The refresh for where no answer may have come before it, or where nobody pressed anything. Without a connection the
 * page stays as it is. `wanted` is asked once the server has answered. Gives whether it did.
 */
export async function refreshPage(router: Router, wanted = () => true) {
  const answered = await serverAnswers()
  if (answered && wanted()) router.refresh()
  return answered
}

const LOOKS = 24
const BETWEEN_LOOKS_MS = 5_000
let latest = 0

/**
 * The refresh after something he did. Left out, the page would stay old without a word, and he could do it once more. So
 * without a connection it looks again, for 2 minutes, until he goes to another page. The first time it refreshes there
 * too: Next keeps what a page looked like for half a minute.
 */
export async function refreshAfter(router: Router) {
  const mine = ++latest
  const page = window.location.pathname
  if (await refreshPage(router)) return
  const wanted = () => mine === latest && window.location.pathname === page
  for (let look = 1; look < LOOKS; look++) {
    await new Promise((r) => setTimeout(r, BETWEEN_LOOKS_MS))
    if (!wanted() || (await refreshPage(router, wanted))) return
  }
}
