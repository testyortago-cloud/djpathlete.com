// components/admin/study/study-api.ts — the one fetch helper the Study screens share. A failed call throws the
// route's own `error` text, so a toast can show it as is, with the answer's `status` and whole body (`data`) on it.
import { isSessionAlive } from "@/components/auth/SessionExpiryGuard"

export const STUDY_API = "/api/admin/study"
export const GENERIC_ERROR = "Something went wrong. Try again."
const NO_ANSWER = "No answer came back. Check your connection, then try again."

/** The last answer was that he is signed out, and he is told to sign in again in another tab: see refreshPage. */
let signedOut = false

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
  signedOut = res.status === 401
  const data = await res.json().catch(() => null)
  if (!res.ok) {
    // Only words are shown. A route that answers with a list of what was wrong would read "[object Object]".
    const said = (data as { error?: unknown } | null)?.error
    throw Object.assign(new Error(typeof said === "string" && said.trim() ? said : GENERIC_ERROR), {
      status: res.status,
      data,
    })
  }
  if (data === null && res.status !== 204) noAnswer()
  return data as T
}

export const messageOf = (err: unknown) => (err instanceof Error ? err.message : GENERIC_ERROR)
/**
 * The HTTP status a failed call carries; undefined when there was no answer of ours: none came, or the host failed with
 * its own page, as when it stops waiting for something that goes on and is paid for.
 */
export function statusOf(err: unknown) {
  const { status, data } = (err ?? {}) as { status?: number; data?: { error?: string } | null }
  return status && status >= 500 && !data?.error ? undefined : status
}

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
 * page stays as it is, and signed out too: the refresh would go to the login page, and what he typed would be gone.
 * `wanted` is asked once the server has answered. Gives whether the page could be drawn again.
 */
export async function refreshPage(router: Router, wanted = () => true) {
  const possible = (await serverAnswers()) && (!signedOut || (await isSessionAlive()))
  if (possible && wanted()) router.refresh()
  return possible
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

/**
 * Deletes a question he asked, with its answer: from Ask, and from the gap list when it is a gap (the same record).
 * False when it had gone already, in another tab.
 */
export async function deleteQuestion(id: string): Promise<boolean> {
  try {
    await studyApi(`${STUDY_API}/questions/${id}`, "DELETE")
    return true
  } catch (err) {
    if (statusOf(err) === 404) return false
    throw err
  }
}

export const QUESTION_DELETED = "Question deleted"
export const QUESTION_GONE = "This question was already deleted."
