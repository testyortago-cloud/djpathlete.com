// @vitest-environment node
import { describe, expect, it } from "vitest"
import {
  INTEGRATION_GROUPS,
  SERVER_ENV_VARS,
  buildIntegrationCards,
  type IntegrationInputs,
} from "@/lib/integrations/catalog"

const NOTHING: IntegrationInputs = {
  platforms: [],
  calendars: [],
  gsc: { connected: false, site: null, broken: false },
  output: { connected: false, account: null, error: false },
  envSet: new Set(),
}

const card = (input: IntegrationInputs, key: string) => buildIntegrationCards(input).find((c) => c.key === key)!

describe("buildIntegrationCards", () => {
  it("lists every service once, each in a known group", () => {
    const cards = buildIntegrationCards(NOTHING)
    expect(cards.map((c) => c.key)).toEqual([
      "calendly",
      "gmail",
      "facebook",
      "instagram",
      "tiktok",
      "youtube",
      "linkedin",
      "gsc",
      "google_ads",
      "output",
      "resend",
      "twilio",
      "ga4",
      "stripe",
      "printful",
      "ghl",
      "openrouter",
    ])
    for (const c of cards) expect(INTEGRATION_GROUPS).toContain(c.group)
  })

  it("shows nothing connected when nothing is", () => {
    const statuses = new Set(buildIntegrationCards(NOTHING).map((c) => c.status))
    expect([...statuses].sort()).toEqual(["not_connected", "server_missing"])
  })

  // The screens these cards open used to be linked from Settings. This page is
  // now their door, so each must still be reachable from a card.
  it("opens the existing setup screen for each connected service", () => {
    const hrefs = Object.fromEntries(buildIntegrationCards(NOTHING).map((c) => [c.key, c.href]))
    expect(hrefs).toMatchObject({
      calendly: "/admin/bookings/calendar",
      gmail: "/admin/inbox",
      facebook: "/admin/platform-connections",
      gsc: "/admin/integrations/gsc",
      google_ads: "/admin/ads/settings",
      output: "/admin/settings/output-sports",
    })
  })

  it("maps a platform row's status and shows its account", () => {
    const input = {
      ...NOTHING,
      platforms: [
        { plugin_name: "instagram" as const, status: "connected" as const, account_handle: "@djpathlete" },
        { plugin_name: "tiktok" as const, status: "error" as const, account_handle: "@djp" },
        { plugin_name: "linkedin" as const, status: "paused" as const, account_handle: null },
      ],
    }
    expect(card(input, "instagram")).toMatchObject({ status: "connected", detail: "@djpathlete" })
    expect(card(input, "tiktok")).toMatchObject({ status: "attention" })
    expect(card(input, "linkedin")).toMatchObject({ status: "paused", detail: "Paused" })
    // Control: an untouched platform stays not connected.
    expect(card(input, "facebook").status).toBe("not_connected")
  })

  it("puts a coach who must reconnect Calendly ahead of the ones that work", () => {
    const one = { ...NOTHING, calendars: [{ status: "connected" as const }] }
    expect(card(one, "calendly")).toMatchObject({ status: "connected", detail: "1 coach connected" })
    const mixed = {
      ...NOTHING,
      calendars: [
        { status: "connected" as const },
        { status: "connected" as const },
        { status: "needs_reconnect" as const },
      ],
    }
    expect(card(mixed, "calendly")).toMatchObject({ status: "attention", detail: "1 coach must reconnect" })
  })

  it("flags an expired Search Console sign-in and a failed Output sync", () => {
    const input = {
      ...NOTHING,
      gsc: { connected: true, site: "sc-domain:darrenjpaul.com", broken: true },
      output: { connected: true, account: "coach@example.com", error: true },
    }
    expect(card(input, "gsc").status).toBe("attention")
    expect(card(input, "output").status).toBe("attention")
    const healthy = { ...input, gsc: { ...input.gsc, broken: false }, output: { ...input.output, error: false } }
    expect(card(healthy, "gsc")).toMatchObject({ status: "connected", detail: "sc-domain:darrenjpaul.com" })
    expect(card(healthy, "output")).toMatchObject({ status: "connected", detail: "coach@example.com" })
  })

  it("calls a server-set service ready only when ALL its variables are set", () => {
    expect(card({ ...NOTHING, envSet: new Set(["STRIPE_SECRET_KEY"]) }, "stripe").status).toBe("server_missing")
    expect(card({ ...NOTHING, envSet: new Set(["STRIPE_SECRET_KEY", "STRIPE_WEBHOOK_SECRET"]) }, "stripe").status).toBe(
      "server_ready",
    )
  })

  // The page shows public/integrations/<key>.svg or .png. A card without one
  // renders a broken image.
  it("has a logo file for every card", () => {
    const fs = require("node:fs") as typeof import("node:fs")
    const missing = buildIntegrationCards(NOTHING)
      .map((c) => c.key)
      .filter((k) => !fs.existsSync(`public/integrations/${k}.svg`) && !fs.existsSync(`public/integrations/${k}.png`))
    expect(missing).toEqual([])
  })

  it("reads only variable names, and every one it reads is a real setting", () => {
    expect(SERVER_ENV_VARS).toContain("STRIPE_SECRET_KEY")
    expect(SERVER_ENV_VARS).toContain("TWILIO_AUTH_TOKEN")
    const example = require("node:fs").readFileSync(".env.example", "utf8") as string
    for (const v of SERVER_ENV_VARS) expect(example, `${v} is not in .env.example`).toMatch(new RegExp(`^${v}=`, "m"))
  })
})
