// scripts/lib/study-dev-clone.ts — the guard of the Study scripts that run on a computer: the dev clone, or nothing.
import { createClient } from "@supabase/supabase-js"

const DEV_HOST = "anjvztjiokcgiyhobknq.supabase.co"

/** A service-role client for the dev clone. Throws when .env.local points anywhere else. */
export function devCloneDb() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? ""
  const host = (() => {
    try {
      return new URL(url).hostname
    } catch {
      return "(no NEXT_PUBLIC_SUPABASE_URL)"
    }
  })()
  if (host !== DEV_HOST) throw new Error(`DEV CLONE ONLY: refusing, .env.local points at ${host}`)
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY
  if (!key) throw new Error("SUPABASE_SERVICE_ROLE_KEY is not set in .env.local")
  return createClient(url, key)
}
