import { auth } from "@/lib/auth"
import { MessagingProvider } from "./MessagingProvider"
import { MessagingDock } from "./MessagingDock"

/**
 * Server component that resolves who the viewer is, then mounts the dock.
 *
 * Rendered from the two authenticated shells, so the dock exists on every
 * signed-in page and is absent from marketing and auth routes by construction
 * rather than by a pathname check that has to be maintained.
 */
export async function MessagingMount() {
  const session = await auth()
  if (!session?.user?.id) return null

  // Only the owner and clients chat. Staff used to be mounted as "client",
  // which opened a thread naming themselves as the client (2026-11-29).
  const role = session.user.role
  if (role !== "admin" && role !== "client") return null
  const viewerRole = role

  return (
    <MessagingProvider viewerId={session.user.id} viewerRole={viewerRole}>
      <MessagingDock />
    </MessagingProvider>
  )
}
