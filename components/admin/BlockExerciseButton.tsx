"use client"

import { useState } from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { Ban } from "lucide-react"
import { Button } from "@/components/ui/button"

/**
 * Blocks an exercise for every client of the signed-in coach (the same endpoint the ⊘ in a program uses). Returns
 * whether it worked, and says so in a toast either way.
 */
export async function blockExerciseForAllClients(exerciseId: string, name: string): Promise<boolean> {
  try {
    const res = await fetch("/api/admin/exercises/blocks", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ exercise_id: exerciseId, reason: "Taken out of several AI programs" }),
    })
    if (!res.ok) throw new Error()
    toast.success(`${name} blocked. The AI will not pick it again.`)
    return true
  } catch {
    toast.error(`Could not block ${name}. Please try again.`)
    return false
  }
}

/** One click to block an exercise the coach keeps taking out of AI programs. */
export function BlockExerciseButton({ exerciseId, name }: { exerciseId: string; name: string }) {
  const router = useRouter()
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(false)

  if (done) return <span className="shrink-0 text-xs text-muted-foreground">Blocked</span>
  return (
    <Button
      type="button"
      variant="outline"
      size="sm"
      disabled={busy}
      className="h-7 shrink-0 gap-1 px-2 text-xs"
      onClick={async () => {
        setBusy(true)
        const ok = await blockExerciseForAllClients(exerciseId, name)
        setBusy(false)
        if (ok) {
          setDone(true)
          router.refresh()
        }
      }}
    >
      <Ban className="size-3" />
      {busy ? "Blocking…" : "Block"}
    </Button>
  )
}
