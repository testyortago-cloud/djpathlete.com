import Link from "next/link"
import { ArrowUpRight, ChevronRight } from "lucide-react"
import { requireAdmin } from "@/lib/auth-helpers"
import { listPlatformConnections } from "@/lib/db"
import { getGscProperty } from "@/lib/db/gsc-properties"
import { getSetting } from "@/lib/db/system-settings"
import { getConnection as getOutputConnection } from "@/lib/db/output-sports"
import { listCoachCalendarConnections } from "@/lib/db/coach-calendar-connections"
import { resolveAdminTenant } from "@/lib/tenancy/resolve"
import {
  INTEGRATION_GROUPS,
  SERVER_ENV_VARS,
  buildIntegrationCards,
  type IntegrationCard,
  type IntegrationStatus,
} from "@/lib/integrations/catalog"
import type { PlatformConnection } from "@/types/database"
import { cn } from "@/lib/utils"

export const metadata = { title: "Integrations" }

// Brand logos in public/integrations. The SVGs are written from simple-icons
// (CC0: official path + brand colour, nothing else in the file). Twilio,
// LinkedIn, Printful, GoHighLevel and Output Sports are not in simple-icons:
// those are the vendors' own site icons, as PNG so no third-party SVG is
// served from this origin. Printful and GoHighLevel only publish 32px.
const PNG_LOGOS = new Set(["twilio", "linkedin", "printful", "ghl", "output"])
const logoSrc = (key: string) => `/integrations/${key}.${PNG_LOGOS.has(key) ? "png" : "svg"}`

const STATUS: Record<IntegrationStatus, { label: string; className: string }> = {
  connected: { label: "Connected", className: "bg-success/10 text-success" },
  attention: { label: "Needs attention", className: "bg-error/10 text-error" },
  paused: { label: "Paused", className: "bg-warning/10 text-warning" },
  not_connected: { label: "Not connected", className: "bg-muted text-muted-foreground" },
  server_ready: { label: "Set up", className: "bg-success/10 text-success" },
  server_missing: { label: "Not set up", className: "bg-muted text-muted-foreground" },
}

/**
 * Owner-only: `/admin/integrations` is in no registry prefix, so the proxy
 * denies staff, and this page says the same. It reads platform_connections and
 * gsc_properties, which have no business_id (the same reads the owner-only
 * Platform Connections and Search Console screens make).
 */
export default async function IntegrationsPage() {
  await requireAdmin()
  const { businessId } = await resolveAdminTenant()

  const [platforms, gsc, gscBroken, output, calendars] = await Promise.all([
    listPlatformConnections() as Promise<PlatformConnection[]>,
    getGscProperty(),
    getSetting<boolean>("gsc_oauth_broken", false),
    getOutputConnection(businessId),
    listCoachCalendarConnections(businessId),
  ])

  const cards = buildIntegrationCards({
    // Reduced here so credentials never leave this function.
    platforms: platforms.map((p) => ({
      plugin_name: p.plugin_name,
      status: p.status,
      account_handle: p.account_handle,
    })),
    calendars: calendars.map((c) => ({ status: c.status })),
    gsc: { connected: !!gsc, site: gsc?.site_url ?? null, broken: gscBroken },
    output: { connected: !!output, account: output?.account_email ?? null, error: !!output?.last_error },
    envSet: new Set(SERVER_ENV_VARS.filter((v) => !!process.env[v])),
  })

  const count = (s: IntegrationStatus[]) => cards.filter((c) => s.includes(c.status)).length
  const attention = count(["attention"])

  return (
    <div>
      <h1 className="text-2xl font-semibold text-primary">Integrations</h1>
      <p className="mt-1 max-w-2xl text-sm text-muted-foreground">
        Every outside service the app works with, in one place. Open one to connect it or change its settings.
      </p>
      <p className="mt-3 text-sm text-foreground">
        <span className="font-semibold">{count(["connected", "server_ready"])}</span> working
        {attention > 0 && (
          <>
            {" · "}
            <span className="font-semibold text-error">
              {attention} {attention === 1 ? "needs" : "need"} attention
            </span>
          </>
        )}
        {" · "}
        <span className="font-semibold">{count(["not_connected", "server_missing", "paused"])}</span> not in use
      </p>

      {INTEGRATION_GROUPS.map((group) => {
        const inGroup = cards.filter((c) => c.group === group)
        if (inGroup.length === 0) return null
        return (
          <section key={group} className="mt-8">
            <h2 className="mb-3 text-xs font-semibold uppercase tracking-[0.15em] text-muted-foreground">{group}</h2>
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-3">
              {inGroup.map((card) => (
                <IntegrationTile key={card.key} card={card} />
              ))}
            </div>
          </section>
        )
      })}
    </div>
  )
}

function IntegrationTile({ card }: { card: IntegrationCard }) {
  const status = STATUS[card.status]
  const body = (
    <>
      <div className="flex items-start gap-3">
        <div className="flex size-10 shrink-0 items-center justify-center rounded-lg border border-border bg-white">
          {/* Decorative: the name is right beside it. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={logoSrc(card.key)} alt="" width={24} height={24} className="size-6 rounded-sm object-contain" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-start justify-between gap-2">
            <p className="font-semibold text-primary">{card.name}</p>
            <span className={cn("shrink-0 rounded-full px-2 py-0.5 text-xs font-medium", status.className)}>
              {status.label}
            </span>
          </div>
          <p className="mt-1 text-sm text-muted-foreground">{card.purpose}</p>
        </div>
      </div>
      <div className="mt-3 flex items-center justify-between gap-2 border-t border-border pt-3 text-xs">
        <span className={cn("truncate", card.status === "attention" ? "text-error" : "text-muted-foreground")}>
          {card.detail ?? " "}
        </span>
        {card.href && (
          <span className="flex shrink-0 items-center gap-1 font-semibold text-primary">
            {card.external ? "Open" : "Settings"}
            {card.external ? <ArrowUpRight className="size-3.5" /> : <ChevronRight className="size-3.5" />}
          </span>
        )}
      </div>
    </>
  )

  const frame = "block rounded-xl border border-border bg-white p-4 shadow-sm"
  if (!card.href) return <div className={frame}>{body}</div>
  if (card.external)
    return (
      <a
        href={card.href}
        target="_blank"
        rel="noopener noreferrer"
        className={cn(frame, "transition-colors hover:border-primary/30")}
      >
        {body}
      </a>
    )
  return (
    <Link href={card.href} className={cn(frame, "transition-colors hover:border-primary/30")}>
      {body}
    </Link>
  )
}
