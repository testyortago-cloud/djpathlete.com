"use client"

import { startTransition, useEffect } from "react"
import { useRouter } from "next/navigation"
import { getSession } from "next-auth/react"
import { ErrorState } from "@/components/shared/ErrorState"
import { loginRedirectUrl } from "@/components/auth/SessionExpiryGuard"
import { hardNavigate } from "@/lib/hard-navigate"

/** Next gives `error` and `reset`. The words are for a part of the admin that has its own. */
export default function AdminError({
  error,
  reset,
  title = "This admin page hit an error",
  description = "Something went wrong loading this page. Try again — if the problem keeps happening, copy the reference below and let support know.",
  homeHref = "/admin",
  homeLabel = "Back to dashboard",
}: {
  error: Error & { digest?: string }
  reset: () => void
  title?: string
  description?: string
  homeHref?: string
  homeLabel?: string
}) {
  const router = useRouter()
  useEffect(() => {
    console.error("[admin] Unhandled error:", error)
  }, [error])

  // A stale tab whose session expired can crash into this boundary before the
  // SessionExpiryGuard reacts. If the session is gone, this was never a real
  // page error — send them to log back in instead.
  useEffect(() => {
    let cancelled = false
    getSession()
      .then((session) => {
        if (cancelled || session) return
        hardNavigate(loginRedirectUrl(window.location.pathname, window.location.search))
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [])

  return (
    <div className="p-6">
      <ErrorState
        variant="error"
        title={title}
        description={description}
        // Only `reset` would draw the same failed answer again: the server has to be asked for the page.
        onReset={() =>
          startTransition(() => {
            router.refresh()
            reset()
          })
        }
        homeHref={homeHref}
        homeLabel={homeLabel}
        digest={error.digest}
        fullPage={false}
      />
    </div>
  )
}
