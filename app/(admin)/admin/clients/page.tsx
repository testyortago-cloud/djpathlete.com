import QRCode from "qrcode"
import { Users, UserPlus, UserCheck, ClipboardCheck } from "lucide-react"
import { requirePermission } from "@/lib/permissions/guard"
import { resolveClientScope } from "@/lib/permissions/client-scope"
import { getUsers } from "@/lib/db/users"
import { getAssignments } from "@/lib/db/assignments"
import { getAllProfiles } from "@/lib/db/client-profiles"
import { signCheckinToken } from "@/lib/qr/checkin-token"
import { getClientWeeks } from "@/lib/programs/client-weeks"
import { ClientList, type ClientProgramWeek } from "@/components/admin/ClientList"
import { ClientsPageHeader } from "./ClientsPageHeader"
import type { User, Program, ProgramAssignment } from "@/types/database"

export const metadata = { title: "Clients" }

function baseUrl() {
  return process.env.NEXT_PUBLIC_APP_URL ?? process.env.NEXTAUTH_URL ?? "https://www.darrenjpaul.com"
}

export default async function ClientsPage() {
  const session = await requirePermission("clients")

  const [users, assignments, profiles, scope] = await Promise.all([
    getUsers(),
    getAssignments(),
    getAllProfiles(),
    resolveClientScope({
      id: session.user.id,
      role: session.user.role,
      permissions: session.user.permissions ?? {},
    }),
  ])

  // Self check-in QR (coach displays it; clients scan to check themselves in).
  let qrDataUrl: string | null = null
  let checkinUrl: string | null = null
  if (session?.user?.id) {
    // Guard so a QR-rendering hiccup degrades to "no QR button" rather than
    // taking down the whole client roster (the header no-ops when both are null).
    try {
      checkinUrl = `${baseUrl()}/checkin?token=${encodeURIComponent(signCheckinToken(session.user.id, new Date()))}`
      qrDataUrl = await QRCode.toDataURL(checkinUrl, { width: 320, margin: 1 })
    } catch (err) {
      console.error("Check-in QR generation failed:", err)
      qrDataUrl = null
      checkinUrl = null
    }
  }

  // Scope first, then compute every stat from the scoped set — a staff member
  // must not learn the size of the roster they cannot see.
  const visibleIds = new Set(scope.mode === "assigned" ? scope.clientIds : [])
  const clients = (users as User[]).filter((u) => u.role === "client" && (scope.mode === "all" || visibleIds.has(u.id)))
  // A lead has no account yet (form, inquiry or checkout), so it is counted apart from the roster.
  const leads = clients.filter((u) => u.status === "lead")
  const roster = clients.filter((u) => u.status !== "lead")

  const now = new Date()
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1)
  const newThisMonth = (list: User[]) => list.filter((u) => new Date(u.created_at) >= monthStart).length

  // Active (on a program) — restricted to the clients in view, so the stat
  // tiles agree with the list below them.
  const clientIds = new Set(clients.map((c) => c.id))
  const activeUserIds = new Set(
    (assignments as ProgramAssignment[])
      .filter((a) => a.status === "active" && clientIds.has(a.user_id))
      .map((a) => a.user_id),
  )
  const activeOnProgram = activeUserIds.size

  // Which program, and which week of it, each client is on. A failed read only drops the week.
  const activeAssignments = (assignments as (ProgramAssignment & { programs: Program | null })[]).filter(
    (a) => a.status === "active" && clientIds.has(a.user_id),
  )
  const weeks = await getClientWeeks(activeAssignments).catch((err) => {
    console.error("[clients] client weeks failed:", err)
    return new Map<string, { week: number; totalWeeks: number }>()
  })
  const programsByClient: Record<string, ClientProgramWeek[]> = {}
  for (const a of activeAssignments) {
    programsByClient[a.user_id] = [
      ...(programsByClient[a.user_id] ?? []),
      {
        assignmentId: a.id,
        programId: a.program_id,
        name: a.programs?.name ?? "Program",
        week: weeks.get(a.id)?.week ?? null,
        totalWeeks: weeks.get(a.id)?.totalWeeks ?? null,
      },
    ]
  }

  // Profile completion, over clients only: a lead has no profile to complete.
  const rosterIds = new Set(roster.map((c) => c.id))
  const profilesWithGoals = profiles.filter((p) => p.goals && rosterIds.has(p.user_id))
  const profileCompletion = roster.length > 0 ? Math.round((profilesWithGoals.length / roster.length) * 100) : 0

  return (
    <div>
      <ClientsPageHeader qrDataUrl={qrDataUrl} checkinUrl={checkinUrl} />

      {/* Summary Stats */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4 mb-6">
        <div className="bg-white rounded-xl border border-border p-3 sm:p-4">
          <div className="flex items-center gap-2 sm:gap-3 mb-1.5">
            <div className="flex size-8 sm:size-9 items-center justify-center rounded-lg bg-primary/10">
              <Users className="size-3.5 sm:size-4 text-primary" />
            </div>
            <p className="text-xs sm:text-sm text-muted-foreground">Clients</p>
          </div>
          <p className="text-xl sm:text-2xl font-semibold text-primary">{roster.length}</p>
          <p className="text-xs text-muted-foreground">{newThisMonth(roster)} new this month</p>
        </div>

        <div className="bg-white rounded-xl border border-border p-3 sm:p-4">
          <div className="flex items-center gap-2 sm:gap-3 mb-1.5">
            <div className="flex size-8 sm:size-9 items-center justify-center rounded-lg bg-accent/15">
              <UserPlus className="size-3.5 sm:size-4 text-accent" />
            </div>
            <p className="text-xs sm:text-sm text-muted-foreground">Leads</p>
          </div>
          <p className="text-xl sm:text-2xl font-semibold text-primary">{leads.length}</p>
          <p className="text-xs text-muted-foreground">{newThisMonth(leads)} new this month</p>
        </div>

        <div className="bg-white rounded-xl border border-border p-3 sm:p-4">
          <div className="flex items-center gap-2 sm:gap-3 mb-1.5">
            <div className="flex size-8 sm:size-9 items-center justify-center rounded-lg bg-primary/10">
              <UserCheck className="size-3.5 sm:size-4 text-primary" />
            </div>
            <p className="text-xs sm:text-sm text-muted-foreground">On Program</p>
          </div>
          <p className="text-xl sm:text-2xl font-semibold text-primary">{activeOnProgram}</p>
        </div>

        <div className="bg-white rounded-xl border border-border p-3 sm:p-4">
          <div className="flex items-center gap-2 sm:gap-3 mb-1.5">
            <div className="flex size-8 sm:size-9 items-center justify-center rounded-lg bg-primary/10">
              <ClipboardCheck className="size-3.5 sm:size-4 text-primary" />
            </div>
            <p className="text-xs sm:text-sm text-muted-foreground">Profile Done</p>
          </div>
          <p className="text-xl sm:text-2xl font-semibold text-primary">{profileCompletion}%</p>
        </div>
      </div>

      <ClientList users={clients} programsByClient={programsByClient} />
    </div>
  )
}
