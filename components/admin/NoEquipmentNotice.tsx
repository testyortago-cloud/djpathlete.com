"use client"

import { useEffect, useState } from "react"

/**
 * Says, before a generation, what the AI will do for a client whose profile lists NO equipment. That is the
 * silent case: an empty list used to mean a bodyweight-only program with nothing on screen to say so (3 of 16
 * clients with AI programs, 2026-12-01). The coach's default equipment (Settings > AI Program Policy) now stands
 * in for it, and this names which of the two applies.
 *
 * Renders nothing when the profile lists equipment, when there is no profile (the generator then allows the
 * whole library), or when either read fails: the notice is advice, the generator decides either way.
 */
export function NoEquipmentNotice({
  clientId,
  /** The dialog has the "Limit equipment for this generation" switch, so the notice can point at it. */
  hasOverrideSwitch = false,
}: {
  clientId?: string
  hasOverrideSwitch?: boolean
}) {
  // How many items the coach's default list holds, once the profile is known to list nothing.
  const [defaultCount, setDefaultCount] = useState<number | null>(null)

  useEffect(() => {
    setDefaultCount(null)
    if (!clientId) return
    let cancelled = false
    Promise.all([
      fetch(`/api/admin/questionnaires/${clientId}`).then((r) => (r.ok ? r.json() : null)),
      // A policy that cannot be read must not become "no default set": reject, and the notice stays silent.
      fetch("/api/admin/ai-policy").then((r) => (r.ok ? r.json() : Promise.reject(new Error("policy unreadable")))),
    ])
      .then(([questionnaire, policy]) => {
        if (cancelled) return
        if (!questionnaire?.profile) return
        // A profile with no list at all reads as an empty one to the generator.
        const kit = questionnaire.profile.available_equipment ?? []
        if (!Array.isArray(kit) || kit.length > 0) return
        const fallback = policy?.policy?.default_equipment
        setDefaultCount(Array.isArray(fallback) ? fallback.length : 0)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [clientId])

  if (defaultCount === null) return null
  return (
    <p className="rounded-md border border-warning/40 bg-warning/10 px-2.5 py-2 text-xs text-foreground">
      {defaultCount > 0
        ? `This client's profile lists no equipment. The AI will use your default equipment (${defaultCount} ${defaultCount === 1 ? "item" : "items"}).${hasOverrideSwitch ? " Switch this on to choose something else." : ""}`
        : `This client's profile lists no equipment, so the AI will build a bodyweight-only program. ${hasOverrideSwitch ? "Switch this on to choose equipment, or set" : "Set"} your default equipment in Settings > AI Program Policy.`}
    </p>
  )
}
