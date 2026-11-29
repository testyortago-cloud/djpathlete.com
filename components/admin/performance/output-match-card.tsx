"use client"

import { useCallback, useEffect, useState } from "react"
import { useRouter } from "next/navigation"
import { Link2, Loader2 } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import {
  DataTable,
  DataTableCard,
  DataTableCell,
  DataTableEmpty,
  DataTableFooter,
  DataTableHead,
  DataTableHeader,
  DataTableRow,
  DataTableToolbar,
} from "@/components/ui/data-table"

interface Match {
  athleteId: string
  athleteName: string
  clientId: string
  clientName: string
  clientEmail: string
}

/**
 * Settings > Output Sports: every Output athlete with exactly the same name as one client,
 * linked in one click. The server checks each pair again before linking it.
 */
export function OutputMatchCard() {
  const router = useRouter()
  const [matches, setMatches] = useState<Match[] | null>(null)
  const [ambiguous, setAmbiguous] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const load = useCallback(async () => {
    setError(null)
    try {
      const res = await fetch("/api/admin/output-sports/matches")
      const body = await res.json().catch(() => ({}))
      if (!res.ok) {
        setError(body.error ?? "Could not look for matches in Output.")
        setMatches([])
        return
      }
      setMatches(body.matches)
      setAmbiguous(body.ambiguous)
    } catch {
      setError("Could not reach the app. Check your internet connection and try again.")
      setMatches([])
    }
  }, [])

  useEffect(() => {
    load()
  }, [load])

  async function linkAll() {
    if (!matches?.length) return
    setBusy(true)
    try {
      const res = await fetch("/api/admin/output-sports/matches", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ pairs: matches.map(({ athleteId, clientId }) => ({ athleteId, clientId })) }),
      })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) {
        toast.error(body.error ?? "Could not link the clients.")
        return
      }
      const changed =
        body.skipped > 0 ? ` ${body.skipped} had changed since this list loaded, so link those by hand.` : ""
      toast.success(
        `Linked ${body.linked} ${body.linked === 1 ? "client" : "clients"}. Their Output results come in within the hour.${changed}`,
      )
      router.refresh()
      await load()
    } catch {
      toast.error("Could not reach the app. Check your internet connection and try again.")
    } finally {
      setBusy(false)
    }
  }

  return (
    <DataTableCard>
      <DataTableToolbar className="sm:items-center sm:justify-between">
        <div>
          <h2 className="text-base font-semibold text-primary">Clients with the same name in Output</h2>
          <p className="mt-1 text-sm text-muted-foreground">
            Each Output athlete below has exactly the same name as one client in this app. Check the list, then link
            them all at once.
          </p>
        </div>
        <Button onClick={linkAll} disabled={busy || !matches?.length} className="shrink-0">
          {busy ? <Loader2 className="size-4 animate-spin" /> : <Link2 className="size-4" />}
          {matches?.length ? `Link all ${matches.length}` : "Link all"}
        </Button>
      </DataTableToolbar>
      <DataTable>
        <DataTableHeader>
          <DataTableHead>Output athlete</DataTableHead>
          <DataTableHead>Client in this app</DataTableHead>
        </DataTableHeader>
        <tbody>
          {matches === null ? (
            <DataTableEmpty colSpan={2}>
              <Loader2 className="mx-auto size-5 animate-spin" />
              <span className="sr-only">Looking in Output</span>
            </DataTableEmpty>
          ) : error ? (
            <DataTableEmpty colSpan={2} className="text-error">
              {error}
            </DataTableEmpty>
          ) : matches.length === 0 ? (
            <DataTableEmpty colSpan={2}>No clients left to link by name.</DataTableEmpty>
          ) : (
            matches.map((m) => (
              <DataTableRow key={m.athleteId}>
                <DataTableCell className="font-medium text-foreground">{m.athleteName}</DataTableCell>
                <DataTableCell>
                  <span className="block font-medium text-foreground">{m.clientName}</span>
                  <span className="block text-xs text-muted-foreground">{m.clientEmail}</span>
                </DataTableCell>
              </DataTableRow>
            ))
          )}
        </tbody>
      </DataTable>
      <DataTableFooter className="block space-y-1 text-muted-foreground">
        <p>Their results come in by themselves within the hour of linking.</p>
        {ambiguous > 0 && (
          <p>
            {ambiguous} {ambiguous === 1 ? "name is" : "names are"} shared by more than one person, so{" "}
            {ambiguous === 1 ? "it is" : "they are"} not listed. Link {ambiguous === 1 ? "it" : "those"} from the
            client&apos;s <strong>Performance</strong> page, on the <strong>Tests</strong> tab.
          </p>
        )}
      </DataTableFooter>
    </DataTableCard>
  )
}
