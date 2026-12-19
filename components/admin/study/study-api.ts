// components/admin/study/study-api.ts — the one fetch helper the Study screens share. A failed call throws the
// route's own `error` text, so a toast can show it as is, with the answer's `status` and whole body (`data`) on it.
export const STUDY_API = "/api/admin/study"
export const GENERIC_ERROR = "Something went wrong. Try again."

export async function studyApi<T = unknown>(url: string, method: string, body?: unknown): Promise<T> {
  const res = await fetch(url, {
    method,
    headers: { "content-type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
  const data = await res.json().catch(() => null)
  if (!res.ok) {
    throw Object.assign(new Error((data as { error?: string } | null)?.error ?? GENERIC_ERROR), {
      status: res.status,
      data,
    })
  }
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

/**
 * The refresh for where no answer may have come before it, or where nobody pressed anything. Without a connection the
 * page stays as it is. `wanted` is asked once the server has answered.
 */
export async function refreshPage(router: { refresh: () => void }, wanted = () => true) {
  if ((await serverAnswers()) && wanted()) router.refresh()
}
