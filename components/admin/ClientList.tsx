"use client"

import { useState } from "react"
import Link from "next/link"
import { useRouter, useSearchParams } from "next/navigation"
import {
  Search,
  ChevronLeft,
  ChevronRight,
  Send,
  Pencil,
  Loader2,
  Activity,
  UserCheck,
  UserPlus,
  type LucideIcon,
} from "lucide-react"
import { toast } from "sonner"
import { Input } from "@/components/ui/input"
import { EditClientDialog } from "@/components/admin/EditClientDialog"
import type { User, UserStatus } from "@/types/database"

const PAGE_SIZE_OPTIONS = [10, 25, 50]

/**
 * A "lead" is a users row with no account yet: someone who filled in a form, an inquiry or started a
 * checkout. Everyone else is a client. The two live in separate views so leads never pad the roster.
 */
type View = "clients" | "leads"
const VIEWS: { key: View; label: string; icon: LucideIcon }[] = [
  { key: "clients", label: "Clients", icon: UserCheck },
  { key: "leads", label: "Leads", icon: UserPlus },
]

function getStatusClasses(status: UserStatus): string {
  switch (status) {
    case "active":
      return "bg-success/10 text-success"
    case "lead":
      return "bg-accent/15 text-accent"
    case "inactive":
      return "bg-muted text-muted-foreground"
    case "suspended":
      return "bg-destructive/10 text-destructive"
    default:
      return "bg-muted text-muted-foreground"
  }
}

/** An active program a client is on, and the week of it their Workouts page opens on (null if that read failed). */
export interface ClientProgramWeek {
  assignmentId: string
  programId: string
  name: string
  week: number | null
  totalWeeks: number | null
}

export function ClientList({
  users,
  programsByClient = {},
}: {
  users: User[]
  programsByClient?: Record<string, ClientProgramWeek[]>
}) {
  const router = useRouter()
  const searchParams = useSearchParams()
  // Kept in the URL (?view=leads) so Back from a lead's page lands on the Leads view again.
  const [view, setView] = useState<View>(searchParams.get("view") === "leads" ? "leads" : "clients")
  const [search, setSearch] = useState("")
  const [statusFilter, setStatusFilter] = useState<string>("all")
  const [page, setPage] = useState(1)
  const [perPage, setPerPage] = useState(10)
  const [sendingInviteId, setSendingInviteId] = useState<string | null>(null)
  const [editingClient, setEditingClient] = useState<User | null>(null)

  async function handleSendInvite(client: User) {
    setSendingInviteId(client.id)
    try {
      const res = await fetch(`/api/admin/clients/${client.id}/send-invite`, { method: "POST" })
      const data = await res.json().catch(() => ({}))
      if (!res.ok) {
        toast.error(data.error || "Failed to send invite")
        return
      }
      toast.success(`Invite sent to ${client.email}`)
    } catch {
      toast.error("An unexpected error occurred")
    } finally {
      setSendingInviteId(null)
    }
  }

  function switchView(next: View) {
    setView(next)
    setStatusFilter("all")
    setPage(1)
    const params = new URLSearchParams(window.location.search)
    if (next === "leads") params.set("view", "leads")
    else params.delete("view")
    const qs = params.toString()
    window.history.replaceState(null, "", qs ? `?${qs}` : window.location.pathname)
  }

  const q = search.toLowerCase()
  const matches = (c: User) =>
    (!q ||
      c.first_name.toLowerCase().includes(q) ||
      c.last_name.toLowerCase().includes(q) ||
      c.email.toLowerCase().includes(q)) &&
    (statusFilter === "all" || c.status === statusFilter)
  // The search runs over both views, so each badge says where the matches are.
  const byView: Record<View, User[]> = {
    clients: users.filter((c) => c.status !== "lead" && matches(c)),
    leads: users.filter((c) => c.status === "lead" && matches(c)),
  }
  const filtered = byView[view]

  const totalPages = Math.ceil(filtered.length / perPage)
  const paginated = filtered.slice((page - 1) * perPage, page * perPage)

  return (
    <div>
      <div
        role="tablist"
        aria-label="Clients or leads"
        className="mb-4 inline-flex gap-1 rounded-xl bg-white p-1 shadow-sm ring-1 ring-border"
      >
        {VIEWS.map(({ key, label, icon: Icon }) => {
          const active = view === key
          return (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={active}
              onClick={() => switchView(key)}
              className={`inline-flex h-10 items-center gap-2 rounded-lg px-4 text-sm font-semibold transition-colors ${
                active
                  ? "bg-primary text-white shadow-sm"
                  : "text-muted-foreground hover:bg-surface hover:text-foreground"
              }`}
            >
              <Icon className="size-4" />
              {label}
              <span
                className={`rounded-full px-2 py-0.5 text-xs tabular-nums ${
                  active ? "bg-white/20 text-white" : "bg-muted text-muted-foreground"
                }`}
              >
                {byView[key].length}
              </span>
            </button>
          )
        })}
      </div>

      <div className="bg-white rounded-xl border border-border shadow-sm">
        {/* Toolbar */}
        <div className="p-4 border-b border-border flex flex-col sm:flex-row gap-3">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-muted-foreground" />
            <Input
              placeholder={view === "leads" ? "Search leads..." : "Search clients..."}
              value={search}
              onChange={(e) => {
                setSearch(e.target.value)
                setPage(1)
              }}
              className="pl-9 h-9"
            />
          </div>
          {view === "clients" && (
            <div className="flex gap-2">
              <select
                value={statusFilter}
                onChange={(e) => {
                  setStatusFilter(e.target.value)
                  setPage(1)
                }}
                className="h-9 rounded-lg border border-border bg-white px-3 text-sm text-foreground"
              >
                <option value="all">All Status</option>
                <option value="active">Active</option>
                <option value="inactive">Inactive</option>
                <option value="suspended">Suspended</option>
              </select>
            </div>
          )}
        </div>

        {/* Table */}
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border bg-surface/50">
                <th className="text-left px-4 py-3 font-medium text-muted-foreground">Name</th>
                <th className="text-left px-4 py-3 font-medium text-muted-foreground">Program</th>
                <th className="text-left px-4 py-3 font-medium text-muted-foreground">Email</th>
                <th className="text-left px-4 py-3 font-medium text-muted-foreground">Status</th>
                <th className="text-left px-4 py-3 font-medium text-muted-foreground">
                  {view === "leads" ? "Added" : "Joined"}
                </th>
                <th className="text-right px-4 py-3 font-medium text-muted-foreground">Actions</th>
              </tr>
            </thead>
            <tbody>
              {paginated.map((client) => (
                <tr
                  key={client.id}
                  className="border-b border-border last:border-b-0 hover:bg-surface/30 transition-colors"
                >
                  <td className="px-4 py-3">
                    <Link href={`/admin/clients/${client.id}`} className="font-medium text-primary hover:underline">
                      {client.first_name} {client.last_name}
                    </Link>
                  </td>
                  <td className="px-4 py-3">
                    {programsByClient[client.id]?.length ? (
                      <div className="flex flex-col gap-1">
                        {programsByClient[client.id].map((p) => (
                          <div key={p.assignmentId} className="flex items-center gap-1.5">
                            <Link
                              href={`/admin/programs/${p.programId}`}
                              className="max-w-[12rem] truncate text-foreground hover:underline"
                              title={p.name}
                            >
                              {p.name}
                            </Link>
                            {p.week != null && (
                              <span className="inline-flex shrink-0 items-center rounded-full px-2 py-0.5 text-xs font-medium bg-primary/10 text-primary whitespace-nowrap">
                                Week {p.week} of {p.totalWeeks}
                              </span>
                            )}
                          </div>
                        ))}
                      </div>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-muted-foreground">{client.email}</td>
                  <td className="px-4 py-3">
                    <span
                      className={`inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium capitalize ${getStatusClasses(client.status)}`}
                    >
                      {client.status}
                    </span>
                  </td>
                  <td className="px-4 py-3 text-muted-foreground">
                    {new Date(client.created_at).toLocaleDateString()}
                  </td>
                  <td className="px-4 py-3">
                    <div className="flex items-center justify-end gap-1.5">
                      {client.status === "lead" && (
                        <button
                          type="button"
                          onClick={() => handleSendInvite(client)}
                          disabled={sendingInviteId === client.id}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-accent text-accent-foreground hover:bg-accent/90 disabled:opacity-50 px-2.5 py-1 text-xs font-medium transition-colors"
                          title="Send registration invite"
                        >
                          {sendingInviteId === client.id ? (
                            <Loader2 className="size-3 animate-spin" />
                          ) : (
                            <Send className="size-3" />
                          )}
                          Invite
                        </button>
                      )}
                      <Link
                        href={`/admin/clients/${client.id}/performance`}
                        className="inline-flex items-center gap-1.5 rounded-lg bg-primary/10 text-primary hover:bg-primary/15 px-2.5 py-1 text-xs font-medium transition-colors"
                        title="Open performance database"
                      >
                        <Activity className="size-3" />
                        Performance
                      </Link>
                      <button
                        type="button"
                        onClick={() => setEditingClient(client)}
                        className="inline-flex items-center justify-center rounded-lg border border-border bg-white hover:bg-surface size-7 transition-colors"
                        title="Edit client"
                      >
                        <Pencil className="size-3.5 text-muted-foreground" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
              {paginated.length === 0 && (
                <tr>
                  <td colSpan={6} className="px-4 py-12 text-center text-muted-foreground">
                    {search || statusFilter !== "all"
                      ? `No ${view} found matching your filters.`
                      : view === "leads"
                        ? "No leads yet. People who fill in a form or start a checkout show up here."
                        : "No clients yet."}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination */}
        <div className="p-4 border-t border-border flex items-center justify-between text-sm">
          <div className="flex items-center gap-2 text-muted-foreground">
            <span>Rows per page:</span>
            <select
              value={perPage}
              onChange={(e) => {
                setPerPage(Number(e.target.value))
                setPage(1)
              }}
              className="h-8 rounded border border-border bg-white px-2 text-sm"
            >
              {PAGE_SIZE_OPTIONS.map((size) => (
                <option key={size} value={size}>
                  {size}
                </option>
              ))}
            </select>
            <span className="ml-2">
              {filtered.length === 0 ? "0" : `${(page - 1) * perPage + 1}-${Math.min(page * perPage, filtered.length)}`}{" "}
              of {filtered.length}
            </span>
          </div>
          <div className="flex items-center gap-1">
            <button
              onClick={() => setPage(page - 1)}
              disabled={page <= 1}
              className="p-1.5 rounded-lg hover:bg-surface disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
            >
              <ChevronLeft className="size-4" />
            </button>
            <button
              onClick={() => setPage(page + 1)}
              disabled={page >= totalPages}
              className="p-1.5 rounded-lg hover:bg-surface disabled:opacity-30 disabled:cursor-not-allowed transition-colors"
            >
              <ChevronRight className="size-4" />
            </button>
          </div>
        </div>

        {editingClient && (
          <EditClientDialog
            open={!!editingClient}
            onOpenChange={(o) => {
              if (!o) {
                setEditingClient(null)
                router.refresh()
              }
            }}
            client={editingClient}
          />
        )}
      </div>
    </div>
  )
}
