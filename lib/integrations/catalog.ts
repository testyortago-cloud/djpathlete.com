import type { CoachCalendarStatus, PlatformConnectionStatus, PlatformPluginName } from "@/types/database"

/**
 * The Integrations page: every outside service the app talks to, with its
 * status and the screen where it is set up. Pure: the page does the reads and
 * hands them in, so this decides labels and states without touching a database.
 *
 * Two kinds of integration, and the page shows the difference:
 * - CONNECTED from a screen (Calendly, Gmail, Google Ads, Search Console, the
 *   social platforms, Output Sports). Each card opens that screen; no
 *   connect flow is rebuilt here.
 * - SET ON THE SERVER by environment variables (Stripe, Resend, Twilio,
 *   GoHighLevel, Printful, GA4, OpenRouter). Status only: present or missing.
 *   Only presence is read, never a value.
 */

export type IntegrationStatus =
  | "connected"
  | "attention"
  | "paused"
  | "not_connected"
  | "server_ready"
  | "server_missing"

export interface IntegrationCard {
  key: string
  name: string
  /** What it does for the business, in plain words. */
  purpose: string
  group: IntegrationGroup
  status: IntegrationStatus
  /** A short fact about the connection: the account, or what needs doing. */
  detail: string | null
  /** Where it is set up. Absent for a server-set service with no screen. */
  href: string | null
  external?: boolean
}

export const INTEGRATION_GROUPS = [
  "Calendar & bookings",
  "Email & texts",
  "Social media",
  "Search & ads",
  "Payments & shop",
  "Performance testing",
  "CRM & AI",
] as const
export type IntegrationGroup = (typeof INTEGRATION_GROUPS)[number]

export interface IntegrationInputs {
  /** platform_connections rows, reduced to what a card may show. Never credentials. */
  platforms: { plugin_name: PlatformPluginName; status: PlatformConnectionStatus; account_handle: string | null }[]
  /** This business's coaches' Calendly connections. */
  calendars: { status: CoachCalendarStatus }[]
  gsc: { connected: boolean; site: string | null; broken: boolean }
  output: { connected: boolean; account: string | null; error: boolean }
  /** Names of environment variables that are set. Values never pass through here. */
  envSet: ReadonlySet<string>
}

const SERVER_SET: {
  key: string
  name: string
  purpose: string
  group: IntegrationGroup
  vars: string[]
  href: string | null
  external?: boolean
}[] = [
  {
    key: "resend",
    name: "Resend",
    purpose: "Sends the app's emails: receipts, reminders, newsletters.",
    group: "Email & texts",
    vars: ["RESEND_API_KEY"],
    href: null,
  },
  {
    key: "twilio",
    name: "Twilio",
    purpose: "Sends and receives text messages.",
    group: "Email & texts",
    vars: ["TWILIO_ACCOUNT_SID", "TWILIO_AUTH_TOKEN"],
    href: "/admin/sms",
  },
  {
    key: "ga4",
    name: "Google Analytics",
    purpose: "Website visitor numbers for Reports.",
    group: "Search & ads",
    vars: ["GA4_PROPERTY_ID", "GA4_SERVICE_ACCOUNT_JSON"],
    href: "/admin/analytics",
  },
  {
    key: "stripe",
    name: "Stripe",
    purpose: "Takes card payments for programs, packs, memberships and the shop.",
    group: "Payments & shop",
    vars: ["STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET"],
    href: "https://dashboard.stripe.com",
    external: true,
  },
  {
    key: "printful",
    name: "Printful",
    purpose: "Prints and ships the shop's merchandise.",
    group: "Payments & shop",
    vars: ["PRINTFUL_API_KEY"],
    href: "/admin/shop/products",
  },
  {
    key: "ghl",
    name: "GoHighLevel",
    purpose: "Copies new leads and contacts into your GoHighLevel account.",
    group: "CRM & AI",
    vars: ["GHL_API_KEY", "GHL_LOCATION_ID"],
    href: null,
  },
  {
    key: "openrouter",
    name: "AI models (OpenRouter)",
    purpose: "Powers program generation, the assistant and the marketing agents.",
    group: "CRM & AI",
    vars: ["OPENROUTER_API_KEY"],
    href: "/admin/settings/ai-policy",
  },
]

const SOCIAL: { plugin: PlatformPluginName; name: string; purpose: string }[] = [
  { plugin: "facebook", name: "Facebook", purpose: "Publishes posts to your Facebook page." },
  { plugin: "instagram", name: "Instagram", purpose: "Publishes posts, reels and stories." },
  { plugin: "tiktok", name: "TikTok", purpose: "Publishes videos or sends them to your drafts." },
  { plugin: "youtube", name: "YouTube", purpose: "Uploads videos and Shorts." },
  { plugin: "linkedin", name: "LinkedIn", purpose: "Publishes posts to your LinkedIn profile." },
]

function fromPlatform(status: PlatformConnectionStatus | undefined, handle: string | null) {
  switch (status) {
    case "connected":
      return { status: "connected" as const, detail: handle }
    case "error":
      return { status: "attention" as const, detail: "Connection failed. Open it to reconnect." }
    case "paused":
      return { status: "paused" as const, detail: handle ? `${handle} (paused)` : "Paused" }
    default:
      return { status: "not_connected" as const, detail: null }
  }
}

export function buildIntegrationCards(input: IntegrationInputs): IntegrationCard[] {
  const platform = (p: PlatformPluginName) => input.platforms.find((r) => r.plugin_name === p)
  const cards: IntegrationCard[] = []

  // Calendly: one connection per coach. Any coach needing a reconnect is the headline.
  const live = input.calendars.filter((c) => c.status === "connected").length
  const broken = input.calendars.filter((c) => ["needs_reconnect", "plan_lapsed", "error"].includes(c.status)).length
  cards.push({
    key: "calendly",
    name: "Calendly",
    purpose: "Lets clients book calls and sessions with each coach.",
    group: "Calendar & bookings",
    status: broken > 0 ? "attention" : live > 0 ? "connected" : "not_connected",
    detail:
      broken > 0
        ? `${broken} coach${broken === 1 ? "" : "es"} must reconnect`
        : live > 0
          ? `${live} coach${live === 1 ? "" : "es"} connected`
          : null,
    href: "/admin/bookings/calendar",
  })

  const gmail = platform("gmail")
  cards.push({
    key: "gmail",
    name: "Gmail",
    purpose: "Read and reply to lead emails from the Inbox.",
    group: "Email & texts",
    ...fromPlatform(gmail?.status, gmail?.account_handle ?? null),
    href: "/admin/inbox",
  })

  for (const s of SOCIAL) {
    const row = platform(s.plugin)
    cards.push({
      key: s.plugin,
      name: s.name,
      purpose: s.purpose,
      group: "Social media",
      ...fromPlatform(row?.status, row?.account_handle ?? null),
      href: "/admin/platform-connections",
    })
  }

  cards.push({
    key: "gsc",
    name: "Google Search Console",
    purpose: "Shows which searches bring people to the website.",
    group: "Search & ads",
    status: input.gsc.broken ? "attention" : input.gsc.connected ? "connected" : "not_connected",
    detail: input.gsc.broken ? "Google sign-in expired. Open it to reconnect." : input.gsc.site,
    href: "/admin/integrations/gsc",
  })

  const ads = platform("google_ads")
  cards.push({
    key: "google_ads",
    name: "Google Ads",
    purpose: "Runs and reports on your ad campaigns.",
    group: "Search & ads",
    ...fromPlatform(ads?.status, ads?.account_handle ?? null),
    href: "/admin/ads/settings",
  })

  cards.push({
    key: "output",
    name: "Output Sports",
    purpose: "Pulls each client's jump, sprint and lift results into Performance tests.",
    group: "Performance testing",
    status: input.output.error ? "attention" : input.output.connected ? "connected" : "not_connected",
    detail: input.output.error ? "Last sync failed. Open it to see why." : input.output.account,
    href: "/admin/settings/output-sports",
  })

  for (const s of SERVER_SET) {
    const ready = s.vars.every((v) => input.envSet.has(v))
    cards.push({
      key: s.key,
      name: s.name,
      purpose: s.purpose,
      group: s.group,
      status: ready ? "server_ready" : "server_missing",
      detail: ready ? "Set up on the server" : "Not set up on the server",
      href: s.href,
      external: s.external,
    })
  }

  return cards
}

/** Every environment variable the server-set cards read, so the page checks exactly these. */
export const SERVER_ENV_VARS: readonly string[] = SERVER_SET.flatMap((s) => s.vars)
