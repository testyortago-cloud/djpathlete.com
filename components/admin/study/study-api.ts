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
