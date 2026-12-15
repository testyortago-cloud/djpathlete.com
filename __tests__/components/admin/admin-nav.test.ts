// @vitest-environment node
//
// Pinned to node because the default jsdom environment fails to start a worker
// here (ERR_REQUIRE_ESM out of html-encoding-sniffer). This suite is pure —
// no DOM — and was crashing rather than running, which is indistinguishable
// from passing at a glance. It covers the permission registry and the sidebar
// that reads it, so it going quiet is exactly the coverage you cannot afford
// to lose.
//
// 2026-11-29: the sidebar was regrouped from 58 links to 27, with the rest
// moved into HUBS (one sidebar link, a tab switch across several pages).
// "Reachable" therefore means "in getAllHrefs", which lists every hub tab as
// well as every plain link. The URL-only guarantees below (pipeline, texts,
// chat assistant, campaign revenue) were retargeted to that, not dropped.
import { describe, expect, it } from "vitest"
import {
  filterNavForActor,
  findActiveHref,
  findHubForPath,
  getAdminNav,
  getAllHrefs,
  isNavItemActive,
  isSettingsActive,
  itemPages,
  type AdminNav,
  type NavItem,
} from "@/components/admin/admin-nav"
import { resolvePathRequirement, type PermissionActor } from "@/lib/permissions/registry"

function items(nav: AdminNav): NavItem[] {
  return [...nav.topLinks, ...nav.groupedSections.flatMap((s) => s.items), ...nav.standaloneLinks]
}

function section(nav: AdminNav, title: string) {
  return nav.groupedSections.find((s) => s.title === title)
}

/** The hub (or plain link) whose pages include `href`. */
function owner(nav: AdminNav, href: string): NavItem | undefined {
  return items(nav).find((i) => itemPages(i).some((p) => p.href === href))
}

describe("getAdminNav — shape", () => {
  it("has Dashboard, Inbox and AI Assistant on top", () => {
    const nav = getAdminNav({ contentStudioEnabled: false })
    expect(nav.topLinks.map((l) => l.label)).toEqual(["Dashboard", "Inbox", "AI Assistant"])
  })

  it("has four sections, Coaching first and the only pinned one", () => {
    const nav = getAdminNav({ contentStudioEnabled: false })
    expect(nav.groupedSections.map((s) => s.title)).toEqual(["Coaching", "Leads & Sales", "Content", "Money"])
    expect(nav.groupedSections.filter((s) => s.pinned).map((s) => s.title)).toEqual(["Coaching"])
  })

  it("keeps the sidebar to 29 links plus Settings (it was 58), under both content flags", () => {
    for (const contentStudioEnabled of [false, true]) {
      expect(items(getAdminNav({ contentStudioEnabled }))).toHaveLength(29)
    }
  })

  it("has Integrations and How-to Guide as the standalone links", () => {
    const nav = getAdminNav({ contentStudioEnabled: false })
    expect(nav.standaloneLinks.map((l) => l.label)).toEqual(["Integrations", "How-to Guide"])
  })

  // Integrations is in no registry prefix, so it resolves to `unmapped`, which
  // denies every staff member whatever they hold: an owner-only page.
  it("shows Integrations to the owner and to no staff member", () => {
    expect(resolvePathRequirement("/admin/integrations")).toEqual({ kind: "unmapped" })
    expect(getAllHrefs(getAdminNav({ contentStudioEnabled: false }))).toContain("/admin/integrations")
    const everything = Object.fromEntries(
      ["clients", "contacts", "schedule", "seo", "website", "commerce", "ai_tools", "social"].map((k) => [k, true]),
    )
    const staff = getAdminNav({ contentStudioEnabled: false, actor: { role: "staff", permissions: everything } })
    expect(getAllHrefs(staff)).not.toContain("/admin/integrations")
  })

  it("has no empty sections and no hub with fewer than two tabs", () => {
    for (const contentStudioEnabled of [false, true]) {
      const nav = getAdminNav({ contentStudioEnabled })
      for (const s of nav.groupedSections) expect(s.items.length).toBeGreaterThan(0)
      for (const i of items(nav)) if (i.tabs) expect(i.tabs.length).toBeGreaterThan(1)
    }
  })

  it("points every hub's link at its first tab", () => {
    for (const i of items(getAdminNav({ contentStudioEnabled: false }))) {
      if (i.tabs) expect(i.href).toBe(i.tabs[0].href)
    }
  })

  it("has no duplicate hrefs across the whole nav, under both content flags", () => {
    for (const contentStudioEnabled of [false, true]) {
      const hrefs = getAllHrefs(getAdminNav({ contentStudioEnabled }))
      expect(new Set(hrefs).size).toBe(hrefs.length)
    }
  })

  // The old sidebar reused ten icons across different pages (Workflow on three).
  // A page's icon is how people find it at a glance, so each page gets its own.
  // A hub may share its icon with ITS OWN tabs only.
  it("gives every page its own icon", () => {
    for (const contentStudioEnabled of [false, true]) {
      const nav = getAdminNav({ contentStudioEnabled })
      const pages = items(nav).flatMap(itemPages)
      expect(new Set(pages.map((p) => p.icon)).size, `contentStudioEnabled=${contentStudioEnabled}`).toBe(pages.length)
      for (const hub of items(nav).filter((i) => i.tabs)) {
        const others = items(nav)
          .filter((i) => i !== hub)
          .flatMap(itemPages)
        expect(
          others.some((p) => p.icon === hub.icon),
          `${hub.label}'s icon is used by another page`,
        ).toBe(false)
      }
    }
  })

  it("names no two pages alike, so 'Pipeline' and 'Products' each mean one thing", () => {
    const pages = items(getAdminNav({ contentStudioEnabled: false })).flatMap(itemPages)
    const labels = pages.map((p) => p.label)
    // A hub's first tab may repeat the hub's own name (Payments > Payments).
    expect(new Set(labels).size).toBe(labels.length)
    expect(labels.filter((l) => l === "Pipeline")).toHaveLength(1)
    expect(owner(getAdminNav({ contentStudioEnabled: false }), "/admin/ads/pipeline")?.tabs?.[2].label).toBe(
      "Funnel Report",
    )
  })

  it("swaps Social for Content Studio when contentStudioEnabled=true", () => {
    const off = section(getAdminNav({ contentStudioEnabled: false }), "Content")
    const on = section(getAdminNav({ contentStudioEnabled: true }), "Content")
    expect(off?.items.find((i) => i.label === "Social")?.tabs?.map((t) => t.href)).toEqual([
      "/admin/social",
      "/admin/calendar",
      "/admin/videos",
    ])
    expect(on?.items.some((i) => i.label === "Content Studio")).toBe(true)
    expect(on?.items.some((i) => i.label === "Social")).toBe(false)
  })

  it("includes Settings in the flattened hrefs, and every href begins with /admin/", () => {
    const hrefs = getAllHrefs(getAdminNav({ contentStudioEnabled: false }))
    expect(hrefs).toContain("/admin/settings")
    for (const href of hrefs) expect(href.startsWith("/admin/")).toBe(true)
  })
})

// THE REGROUP MUST NOT LOSE A PAGE. This is every href the sidebar carried
// before 2026-11-29. Each one must still be reachable as a link or a hub tab,
// except Team & Permissions and Audit Logs, which moved to the Settings page
// (owner-only, like them) — settings-page-links.test.ts pins those two.
describe("getAdminNav — every page the old sidebar reached is still reachable", () => {
  const BOTH = [
    "/admin/dashboard",
    "/admin/inbox",
    "/admin/messages",
    "/admin/pipeline",
    "/admin/contacts",
    "/admin/sequences",
    "/admin/sms",
    "/admin/clients",
    "/admin/schedule",
    "/admin/attendance",
    "/admin/programs",
    "/admin/exercises",
    "/admin/form-reviews",
    "/admin/performance-assessments",
    "/admin/study",
    "/admin/blog",
    "/admin/newsletter",
    "/admin/testimonials",
    "/admin/team-media",
    "/admin/topic-suggestions",
    "/admin/marketing/products",
    "/admin/pages",
    "/admin/funnels",
    "/admin/chat",
    "/admin/integrations/gsc",
    "/admin/seo-agent/memos",
    "/admin/marketing/faqs",
    "/admin/marketing/about",
    "/admin/marketing/athletes",
    "/admin/marketing/step-up",
    "/admin/ads",
    "/admin/ads/campaigns",
    "/admin/ads/pipeline",
    "/admin/ads/agent",
    "/admin/ads/recommendations",
    "/admin/ai-assistant",
    "/admin/ai-insights",
    "/admin/ai-templates",
    "/admin/ai-usage",
    "/admin/bookings",
    "/admin/events",
    "/admin/payments",
    "/admin/books",
    "/admin/session-packs/products",
    "/admin/memberships/plans",
    "/admin/sessions/fees",
    "/admin/analytics",
    "/admin/insights/campaign-revenue",
    "/admin/reviews",
    "/admin/shop/products",
    "/admin/shop/orders",
    "/admin/strategy",
    "/admin/guide",
  ]
  const STUDIO_OFF = ["/admin/social", "/admin/calendar", "/admin/videos"]
  const STUDIO_ON = ["/admin/content"]

  it("with Content Studio off", () => {
    const hrefs = getAllHrefs(getAdminNav({ contentStudioEnabled: false }))
    expect([...BOTH, ...STUDIO_OFF].filter((h) => !hrefs.includes(h))).toEqual([])
  })

  it("with Content Studio on", () => {
    const hrefs = getAllHrefs(getAdminNav({ contentStudioEnabled: true }))
    expect([...BOTH, ...STUDIO_ON].filter((h) => !hrefs.includes(h))).toEqual([])
  })

  it("and Team & Permissions and Audit Logs are no longer in it", () => {
    const hrefs = getAllHrefs(getAdminNav({ contentStudioEnabled: false }))
    expect(hrefs).not.toContain("/admin/team")
    expect(hrefs).not.toContain("/admin/audit-logs")
  })
})

describe("getAdminNav — where things live", () => {
  // Same defect class as the pipeline board below: an admin page reachable
  // only by typing its URL is a page nobody discovers. /admin/chat is the
  // only place a blocked reply can be read, so it has to be findable.
  it("puts the chat assistant list in the Inbox hub, under both content flags", () => {
    for (const contentStudioEnabled of [false, true]) {
      const nav = getAdminNav({ contentStudioEnabled })
      expect(owner(nav, "/admin/chat")?.label).toBe("Inbox")
    }
  })

  // THIS BLOCK HAS BEEN REWRITTEN TWICE, and both times the PREMISE moved
  // rather than the guarantee.
  //
  // 1. Originally there was a top-level "Quizzes" sidebar item, on the reason
  //    that a quiz is pointed at by id and nested under no one funnel, so
  //    nothing would lead you to it.
  // 2. Then the sidebar item went and the funnels board carried an "All
  //    quizzes" link to a list screen, so the quiz was reached from Funnels.
  // 3. Now the list screen is gone too, and this is why: a quiz is not a thing
  //    this product HAS beside funnels, it is something a funnel RUNS. A
  //    standing list made it a permanent top-level concept for every customer,
  //    including the ones being white-labelled who have no quizzes at all.
  //
  // THE GUARANTEE IS UNCHANGED THROUGHOUT: a quiz must never be reachable only
  // by typing its URL. What secures it now is the control on the card of the
  // funnel that runs it, so the test reads the board for that wiring. Delete
  // the wiring and this fails, exactly as deleting the sidebar item used to.
  //
  // What made dropping the LIST safe is that a quiz cannot come into existence
  // without a funnel: `POST /api/admin/funnels` with the quiz template creates
  // the pair in one call and deletes the quiz if the funnel insert fails. The
  // one way to reach an unreferenced quiz is BACKWARDS — `deleteFunnel` leaves
  // the quiz behind — and that hole is tracked separately. A list screen
  // signposted it; it never fixed it.
  it("does NOT carry a top-level Quizzes item — a quiz is reached from its funnel", () => {
    for (const contentStudioEnabled of [false, true]) {
      const nav = getAdminNav({ contentStudioEnabled })
      expect(
        getAllHrefs(nav),
        `Quizzes is back in the sidebar when contentStudioEnabled=${contentStudioEnabled}`,
      ).not.toContain("/admin/funnels/quizzes")
    }
  })

  it("keeps Funnels in the sidebar, which is the door a quiz is now behind", () => {
    for (const contentStudioEnabled of [false, true]) {
      const nav = getAdminNav({ contentStudioEnabled })
      expect(getAllHrefs(nav)).toContain("/admin/funnels")
    }
  })

  it("and the funnels board hands each card the quiz its funnel runs", () => {
    // Read as SOURCE because the board is a server component that queries the
    // database to render.
    //
    // MATCHED ON THE PROP WIRING, not on the word "quiz". The file also carries
    // a long comment explaining why there is no list any more, and a bare word
    // search would be satisfied by the prose that describes the decision rather
    // than by the code that implements it.
    const fs = require("node:fs") as typeof import("node:fs")
    const board = fs.readFileSync("app/(admin)/admin/funnels/page.tsx", "utf8")
    // `quizIdByStep`, NOT `quizUsesInSteps`: the deduped helper collapses a
    // quiz shared by two funnels to one entry, leaving the second card with no
    // Quiz button and no delete warning. Named exactly so this cannot silently
    // regress to the helper that looks equivalent and is not.
    expect(board, "the board must build the step -> quiz map").toContain("quizIdByStep(")
    expect(board, "and hand it to the list").toContain("quizByStepId={quizByStepId}")
  })

  it("and no longer links to a quizzes list, because there is not one", () => {
    // `href="` is part of the match on purpose, for the same prose reason.
    const fs = require("node:fs") as typeof import("node:fs")
    const board = fs.readFileSync("app/(admin)/admin/funnels/page.tsx", "utf8")
    expect(board).not.toContain('href="/admin/funnels/quizzes"')
  })

  // Final review, Important 2: the Lead Engine pipeline board was URL-only —
  // reachable, but not registered anywhere in the sidebar, so a person
  // navigating the app had no way to discover it.
  it("registers the Lead Engine pipeline board as its own link in Leads & Sales", () => {
    const nav = getAdminNav({ contentStudioEnabled: false })
    expect(section(nav, "Leads & Sales")?.items.find((i) => i.href === "/admin/pipeline")?.tabs).toBeUndefined()
  })

  // Two-way SMS, Task 9/10. Same defect class again: /admin/sms was reachable
  // only by typing its URL.
  it("puts the texts inbox in the Inbox hub, under both content flags", () => {
    for (const contentStudioEnabled of [false, true]) {
      expect(owner(getAdminNav({ contentStudioEnabled }), "/admin/sms")?.label).toBe("Inbox")
    }
  })

  // THE LABEL IS LOAD-BEARING. /admin/messages is the coach-to-client in-app
  // chat; calling the SMS screen "Messages" too is the exact confusion the
  // separate route exists to avoid. Pinned as equalities so a rename has to
  // come through here.
  it("names the Inbox tabs by medium: Email, Client Chat, Texts, Website Chat", () => {
    const inbox = getAdminNav({ contentStudioEnabled: false }).topLinks.find((l) => l.label === "Inbox")
    expect(inbox?.tabs?.map((t) => [t.label, t.href])).toEqual([
      ["Email", "/admin/inbox"],
      ["Client Chat", "/admin/messages"],
      ["Texts", "/admin/sms"],
      ["Website Chat", "/admin/chat"],
    ])
    const labels = items(getAdminNav({ contentStudioEnabled: false }))
      .flatMap(itemPages)
      .map((p) => p.label)
    expect(labels.filter((l) => l === "Texts")).toHaveLength(1)
    expect(labels).not.toContain("Messages")
  })

  // Owner decision 2026-11-29: the assistant's tools read every area with no
  // permission filter, and templates are the agents' live prompts, so both are
  // owner-only. `ai_tools` now opens the two read-only reports.
  it("gives staff holding ai_tools the AI reports, not the assistant or templates", () => {
    const nav = getAdminNav({ contentStudioEnabled: false, actor: { role: "staff", permissions: { ai_tools: true } } })
    const hrefs = getAllHrefs(nav)
    expect(hrefs).toContain("/admin/ai-usage")
    expect(hrefs).toContain("/admin/ai-insights")
    expect(hrefs).not.toContain("/admin/ai-assistant")
    expect(hrefs).not.toContain("/admin/ai-templates")
    // The AI Assistant hub is left with one tab, so it becomes a plain "Usage" link.
    expect(owner(nav, "/admin/ai-usage")).toMatchObject({ label: "Usage", href: "/admin/ai-usage" })
  })

  it("shows the owner the whole AI Assistant hub", () => {
    const nav = getAdminNav({ contentStudioEnabled: false, actor: { role: "admin" } })
    expect(owner(nav, "/admin/ai-templates")?.label).toBe("AI Assistant")
  })
})

// Small admin fixes, 2026-09-27: the campaign-to-revenue report
// (app/(admin)/admin/insights/campaign-revenue/page.tsx, Task 9) was URL-only —
// the same defect class as the pipeline board and the texts inbox above.
describe("getAdminNav — Campaign Revenue in the Reports hub", () => {
  it("is the tab right after Analytics, under both contentStudioEnabled variants", () => {
    for (const contentStudioEnabled of [false, true]) {
      const reports = owner(getAdminNav({ contentStudioEnabled }), "/admin/analytics")
      expect(reports?.label).toBe("Reports")
      expect(reports?.tabs?.slice(0, 2).map((t) => [t.label, t.href])).toEqual([
        ["Analytics", "/admin/analytics"],
        ["Campaign Revenue", "/admin/insights/campaign-revenue"],
      ])
    }
  })
})

// This nav carries no per-item permission field: `filterNavForActor` asks
// `canAccessPath(actor, href, "GET")` for each link and each hub tab. Pinned
// here rather than assumed: /admin/insights/campaign-revenue is in none of
// OWNER_ONLY_PREFIXES, OPEN_PREFIXES or PATH_PERMISSIONS, so
// `resolvePathRequirement` answers `unmapped` — and `canAccessPath` treats an
// unmapped path as a DENIAL for every non-admin actor, whatever permissions
// they hold. Nobody built it a permission key, so nobody but the owner can
// even load the page.
describe("filterNavForActor — Campaign Revenue is unmapped, so it denies by default", () => {
  it("resolves /admin/insights/campaign-revenue to `unmapped` in the registry", () => {
    const requirement = resolvePathRequirement("/admin/insights/campaign-revenue")
    expect(requirement).toEqual({ kind: "unmapped" })
  })

  it("hides it from staff even holding the neighbouring `analytics` permission", () => {
    const hrefs = getAllHrefs(
      filterNavForActor(getAdminNav({ contentStudioEnabled: false }), {
        role: "staff",
        permissions: { analytics: "view" },
      }),
    )
    expect(hrefs).toContain("/admin/analytics")
    expect(hrefs).not.toContain("/admin/insights/campaign-revenue")
  })

  it("hides it from staff holding nothing", () => {
    const nav = filterNavForActor(getAdminNav({ contentStudioEnabled: false }), { role: "staff", permissions: {} })
    expect(getAllHrefs(nav)).not.toContain("/admin/insights/campaign-revenue")
  })

  it("shows it to the owner", () => {
    expect(getAllHrefs(getAdminNav({ contentStudioEnabled: false, actor: { role: "admin" } }))).toContain(
      "/admin/insights/campaign-revenue",
    )
  })
})

// ---------------------------------------------------------------------------
// Permission gating for the texts inbox.
//
// The assertion that matters is not "the item names the right key" — there is
// no key on the item — but that the REGISTRY resolves /admin/sms to
// `contacts`, the same permission the page's own `requirePermission` call
// uses, and that the filter therefore behaves.
//
// The `messages` actor is the control, and it is the whole point: a staff
// member who can use the in-app chat but was never given contacts must NOT
// see the texts inbox, because the texts belong to the contacts.
// ---------------------------------------------------------------------------
describe("filterNavForActor — the texts inbox is gated on `contacts`", () => {
  function hrefs(actor: PermissionActor): string[] {
    return getAllHrefs(filterNavForActor(getAdminNav({ contentStudioEnabled: false }), actor))
  }

  it("resolves /admin/sms to the `contacts` permission in the registry", () => {
    const requirement = resolvePathRequirement("/admin/sms")
    expect(requirement).toEqual({ kind: "permission", permission: "contacts" })
  })

  it("shows it to staff holding contacts", () => {
    expect(hrefs({ role: "staff", permissions: { contacts: true } })).toContain("/admin/sms")
  })

  // Was the `messages` actor: that key is gone (client chat is owner-only since
  // 2026-11-29), so the control is now `leads`, which opens the Email tab of the
  // same Inbox hub and must not open Texts.
  it("hides it from staff holding only leads", () => {
    const visible = hrefs({ role: "staff", permissions: { leads: true } })
    expect(visible).not.toContain("/admin/sms")
    expect(visible).toContain("/admin/inbox")
  })

  it("never shows client chat to staff: it is owner-only", () => {
    expect(resolvePathRequirement("/admin/messages")).toEqual({ kind: "owner_only" })
    const everything = Object.fromEntries(
      ["clients", "contacts", "schedule", "leads", "form_reviews"].map((k) => [k, true]),
    )
    expect(hrefs({ role: "staff", permissions: everything })).not.toContain("/admin/messages")
  })

  it("hides it from staff holding nothing", () => {
    expect(hrefs({ role: "staff", permissions: {} })).not.toContain("/admin/sms")
  })

  it("shows it to the owner", () => {
    expect(hrefs({ role: "admin" })).toContain("/admin/sms")
  })
})

describe("filterNavForActor — hubs", () => {
  it("moves a hub's link to the first tab the actor can open", () => {
    // contacts opens Texts and Website Chat, not Email (leads) or Client Chat (messages).
    const nav = getAdminNav({ contentStudioEnabled: false, actor: { role: "staff", permissions: { contacts: true } } })
    const inbox = nav.topLinks.find((l) => l.label === "Inbox")
    expect(inbox?.tabs?.map((t) => t.href)).toEqual(["/admin/sms", "/admin/chat"])
    expect(inbox?.href).toBe("/admin/sms")
  })

  it("turns a hub with one tab left into a plain link named after that page", () => {
    // `website` opens the four page editors and Ad Products, but no other Ads tab:
    // the Ads hub must not lead them to a lone "Ad Products" page under the name "Ads".
    const nav = getAdminNav({ contentStudioEnabled: false, actor: { role: "staff", permissions: { website: true } } })
    const adProducts = items(nav).find((i) => i.href === "/admin/marketing/products")
    expect(adProducts?.label).toBe("Ad Products")
    expect(adProducts?.tabs).toBeUndefined()
    expect(items(nav).some((i) => i.label === "Ads")).toBe(false)
  })

  it("drops a hub with no tab left", () => {
    const nav = getAdminNav({ contentStudioEnabled: false, actor: { role: "staff", permissions: { clients: true } } })
    expect(items(nav).some((i) => i.label === "Inbox")).toBe(false)
  })
})

describe("findHubForPath / isNavItemActive", () => {
  const nav = getAdminNav({ contentStudioEnabled: false })

  it("finds the hub on each of its tabs' own pages", () => {
    expect(findHubForPath(nav, "/admin/sms")?.label).toBe("Inbox")
    expect(findHubForPath(nav, "/admin/sessions/fees")?.label).toBe("Payments")
  })

  // A strip of sibling lists does not belong above a funnel's builder or an
  // order's detail page.
  it("finds no hub on a page below a tab, or on a plain link's page", () => {
    expect(findHubForPath(nav, "/admin/funnels/abc-123")).toBeNull()
    expect(findHubForPath(nav, "/admin/shop/orders/abc-123")).toBeNull()
    expect(findHubForPath(nav, "/admin/clients")).toBeNull()
  })

  // Team & Permissions and Audit Logs left the sidebar for the Settings page.
  // On them, nothing in getAllHrefs matches, so the Settings link must light
  // or the sidebar shows no location at all.
  it("lights Settings on the pages that moved under it, and only there", () => {
    expect(findActiveHref("/admin/team", getAllHrefs(nav))).toBeNull()
    expect(isSettingsActive("/admin/team")).toBe(true)
    expect(isSettingsActive("/admin/audit-logs")).toBe(true)
    expect(isSettingsActive("/admin/settings/ai-policy")).toBe(true)
    expect(isSettingsActive("/admin/team-media")).toBe(false)
    expect(isSettingsActive("/admin/clients")).toBe(false)
  })

  it("lights a hub's sidebar link for any of its tabs, and nothing else", () => {
    const offers = items(nav).find((i) => i.label === "Offers")!
    expect(isNavItemActive(offers, "/admin/shop/orders")).toBe(true)
    expect(isNavItemActive(offers, "/admin/payments")).toBe(false)
    expect(isNavItemActive(offers, null)).toBe(false)
  })
})
