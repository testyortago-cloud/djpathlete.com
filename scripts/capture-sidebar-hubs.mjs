// Photographs the regrouped admin sidebar and the hub tab strips on the REAL app.
//
//   npm run dev                                   # port 3050 (or APP=http://localhost:3061)
//   node scripts/capture-sidebar-hubs.mjs
//
// Read-only: it signs in as the dev admin with a minted session cookie and only
// looks. DEV CLONE ONLY, and it refuses any other project ref outright.
//
// Before shooting, it walks EVERY hub tab page and fails if a page lacks its
// strip, lights the wrong tab or sidebar link, or overflows sideways.

import { mkdirSync, readdirSync, existsSync, readFileSync, rmSync } from "node:fs"
import { join } from "node:path"
import { chromium } from "playwright"
import { encode } from "next-auth/jwt"
import { createClient } from "@supabase/supabase-js"
import { annotate } from "./_annotate-lib.mjs"

const DEV_REF = "anjvztjiokcgiyhobknq"
const APP = process.env.APP ?? "http://localhost:3050"
const OUT = "screenshots/sidebar-hubs"
const DSF = 2

const env = {}
for (const line of readFileSync(".env.local", "utf8").split("\n")) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/)
  if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, "")
}
const ref = new URL(env.NEXT_PUBLIC_SUPABASE_URL).host.split(".")[0]
if (ref !== DEV_REF) throw new Error(`DEV CLONE ONLY; refusing — env points at ${ref}`)
const supabase = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY)

async function launchChromium() {
  try {
    return await chromium.launch()
  } catch (err) {
    const cache = join(process.env.HOME ?? "", "Library/Caches/ms-playwright")
    const shells = existsSync(cache)
      ? readdirSync(cache)
          .filter((d) => d.startsWith("chromium_headless_shell-"))
          .sort((a, b) => Number(b.split("-")[1]) - Number(a.split("-")[1]))
      : []
    for (const shell of shells) {
      const exe = join(cache, shell, "chrome-headless-shell-mac-arm64", "chrome-headless-shell")
      if (existsSync(exe)) return await chromium.launch({ executablePath: exe })
    }
    throw new Error(`no usable chromium. ${String(err).split("\n")[0]}`)
  }
}

const { data: admin } = await supabase
  .from("users")
  .select("id, email, first_name, last_name, role")
  .eq("email", env.DEV_AUTH_BYPASS_EMAIL)
  .single()
if (admin?.role !== "admin") throw new Error(`dev admin not found: ${env.DEV_AUTH_BYPASS_EMAIL}`)

const token = await encode({
  secret: env.NEXTAUTH_SECRET,
  salt: "authjs.session-token",
  token: {
    id: admin.id,
    sub: admin.id,
    email: admin.email,
    name: `${admin.first_name} ${admin.last_name}`,
    role: admin.role,
  },
  maxAge: 24 * 60 * 60,
})

// place: "left" (default) | "right" | "above" | "below" — pick the side that covers nothing the caption is about.
async function markerOn(page, locator, caption, { dx = 0, place = "left" } = {}) {
  const n = await locator.count()
  if (n === 0) {
    console.warn(`  !! MARKER TARGET NOT FOUND — caption mispositioned: "${caption}"`)
    return { x: 120, y: 120, caption }
  }
  if (n > 1) console.warn(`  !! MARKER TARGET MATCHED ${n} ELEMENTS, using the first: "${caption}"`)
  const box = await locator.first().boundingBox()
  if (!box) {
    console.warn(`  !! MARKER TARGET HAS NO BOX — caption mispositioned: "${caption}"`)
    return { x: 120, y: 120, caption }
  }
  const x =
    place === "right"
      ? box.x + box.width + 22
      : place === "above" || place === "below"
        ? box.x + box.width / 2
        : box.x - 22
  const y = place === "above" ? box.y - 18 : place === "below" ? box.y + box.height + 18 : box.y + box.height / 2
  return { x: Math.round((x + dx) * DSF), y: Math.round(y * DSF), caption }
}

const HIDE_CHROME = `nextjs-portal, [aria-label="Messages"], [aria-label^="Messages,"],
  [class*="intercom"], [id*="intercom"] { display: none !important; }`

// Parks the pointer first unless told not to: a pointer left over a tab keeps
// its hover background into the next page's shot.
async function shoot(page, name, opts, { park = true } = {}) {
  if (park) {
    await page.mouse.move(4, 4)
    await page.waitForTimeout(300)
  }
  const raw = `${OUT}/.raw-${name}`
  await page.screenshot({ path: raw })
  const r = await annotate(raw, `${OUT}/${name}`, opts)
  rmSync(raw)
  console.log(`  ${name}  ${r.width}x${r.height}`)
}

async function open(page, path) {
  await page.goto(`${APP}${path}`, { waitUntil: "domcontentloaded", timeout: 120_000 })
  await page.waitForLoadState("networkidle", { timeout: 20_000 }).catch(() => {})
  await page.waitForTimeout(1200)
  if (!page.url().includes(path)) throw new Error(`did not land on ${path} (at ${page.url()})`)
  await page.addStyleTag({ content: HIDE_CHROME })
}

const sidebarLink = (page, label) => page.locator("aside nav a").filter({ hasText: new RegExp(`^\\s*${label}\\s*$`) })
const strip = (page, hub) => page.locator(`main nav[aria-label="${hub}"]`)
const tab = (page, hub, label) => strip(page, hub).getByRole("link", { name: label, exact: true })

// [hub, page, active tab label] for every hub tab, Content Studio off.
const HUB_PAGES = [
  ["Inbox", "/admin/inbox", "Email"],
  ["Inbox", "/admin/messages", "Client Chat"],
  ["Inbox", "/admin/sms", "Texts"],
  ["Inbox", "/admin/chat", "Website Chat"],
  ["AI Assistant", "/admin/ai-assistant", "Assistant"],
  ["AI Assistant", "/admin/ai-templates", "Templates"],
  ["AI Assistant", "/admin/ai-usage", "Usage"],
  ["Schedule", "/admin/schedule", "Sessions"],
  ["Schedule", "/admin/attendance", "Attendance"],
  ["Schedule", "/admin/bookings", "Bookings"],
  ["Funnels & Pages", "/admin/funnels", "Funnels"],
  ["Funnels & Pages", "/admin/pages", "Landing Pages"],
  ["Ads", "/admin/ads", "Overview"],
  ["Ads", "/admin/ads/campaigns", "Campaigns"],
  ["Ads", "/admin/ads/pipeline", "Funnel Report"],
  ["Ads", "/admin/ads/agent", "AI Agent"],
  ["Ads", "/admin/ads/recommendations", "Recommendations"],
  ["Ads", "/admin/marketing/products", "Ad Products"],
  ["Strategy", "/admin/strategy", "Weekly Brief"],
  ["Strategy", "/admin/topic-suggestions", "Topic Ideas"],
  ["Social", "/admin/social", "Posts"],
  ["Social", "/admin/calendar", "Calendar"],
  ["Social", "/admin/videos", "Videos"],
  ["SEO", "/admin/integrations/gsc", "Search Console"],
  ["SEO", "/admin/seo-agent/memos", "Agent Memos"],
  ["Reviews", "/admin/reviews", "Reviews"],
  ["Reviews", "/admin/testimonials", "Testimonials"],
  ["Website Pages", "/admin/marketing/faqs", "FAQs"],
  ["Website Pages", "/admin/marketing/about", "About Page"],
  ["Website Pages", "/admin/marketing/athletes", "Athletes Page"],
  ["Website Pages", "/admin/marketing/step-up", "Step Up Packages"],
  ["Offers", "/admin/session-packs/products", "Session Packs"],
  ["Offers", "/admin/memberships/plans", "Memberships"],
  ["Offers", "/admin/events", "Events"],
  ["Offers", "/admin/shop/products", "Shop Products"],
  ["Offers", "/admin/shop/orders", "Shop Orders"],
  ["Payments", "/admin/payments", "Payments"],
  ["Payments", "/admin/sessions/fees", "Session Fees"],
  ["Reports", "/admin/analytics", "Analytics"],
  ["Reports", "/admin/insights/campaign-revenue", "Campaign Revenue"],
  ["Reports", "/admin/ai-insights", "AI Insights"],
]

const browser = await launchChromium()
mkdirSync(OUT, { recursive: true })

async function context(width, height) {
  const ctx = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: DSF })
  // djp_business = Primary, where the dev clone's seeded data lives. Without it the
  // tenant falls back to an empty "Northcrest Barbell" business.
  await ctx.addCookies([
    { name: "authjs.session-token", value: token, url: APP, httpOnly: true, sameSite: "Lax" },
    { name: "djp_business", value: "00000000-0000-0000-0000-000000000001", url: APP, sameSite: "Lax" },
  ])
  return ctx
}

try {
  // ── 0. Walk every hub page ────────────────────────────────────────────────
  if (!process.env.SKIP_WALK) {
    const ctx = await context(1440, 900)
    const page = await ctx.newPage()
    const failures = []
    // With Content Studio on, /admin/social, /calendar and /videos redirect into it
    // and the sidebar shows a plain Content Studio link instead of the Social hub.
    const studioOn = env.CONTENT_STUDIO_ENABLED === "true"
    console.log(`  Content Studio ${studioOn ? "ON: skipping the Social hub" : "off"}`)
    for (const [hub, path, label] of HUB_PAGES.filter(([hub]) => !(studioOn && hub === "Social"))) {
      try {
        await open(page, path)
        const active = await strip(page, hub).locator('a[aria-current="page"]').allTextContents()
        const lit = await page.locator('aside nav a[aria-current="page"]').allTextContents()
        const sideways = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
        const problems = []
        if (active.join("|").trim() !== label) problems.push(`active tab ${JSON.stringify(active)}`)
        if (lit.join("|").trim() !== hub) problems.push(`sidebar lit ${JSON.stringify(lit)}`)
        if (sideways > 0) problems.push(`overflows sideways by ${sideways}px`)
        console.log(`  ${problems.length ? "FAIL" : "ok  "} ${path.padEnd(36)} ${problems.join("; ")}`)
        if (problems.length) failures.push(`${path}: ${problems.join("; ")}`)
      } catch (err) {
        console.log(`  FAIL ${path.padEnd(36)} ${String(err).split("\n")[0]}`)
        failures.push(`${path}: ${String(err).split("\n")[0]}`)
      }
    }
    // A plain page and a page below a tab get no strip.
    for (const path of ["/admin/clients", "/admin/pipeline", ...(studioOn ? ["/admin/content"] : [])]) {
      await open(page, path)
      const strips = await page.locator("main > div > nav[aria-label]").count()
      console.log(`  ${strips ? "FAIL" : "ok  "} ${path.padEnd(36)} no strip (${strips})`)
      if (strips) failures.push(`${path}: has a strip`)
    }
    // Pages moved under Settings light the Settings link, and nothing in the nav.
    for (const path of ["/admin/team", "/admin/audit-logs"]) {
      await open(page, path)
      const settingsLit = await page.locator('aside a[href="/admin/settings"][aria-current="page"]').count()
      const navLit = await page.locator('aside nav a[aria-current="page"]').count()
      const ok = settingsLit === 1 && navLit === 0
      console.log(`  ${ok ? "ok  " : "FAIL"} ${path.padEnd(36)} Settings lit (${settingsLit}), nav lit (${navLit})`)
      if (!ok) failures.push(`${path}: Settings lit ${settingsLit}, nav lit ${navLit}`)
    }
    // The sidebar's Offers link opens its first tab, Events (no page guard).
    await open(page, "/admin/dashboard")
    await page.locator('aside button[aria-controls="admin-sidebar-section-money"]').click()
    await sidebarLink(page, "Offers").click()
    await page.waitForURL(/\/admin\/events$/, { timeout: 60_000 }).catch(() => {})
    const offersOk = new URL(page.url()).pathname === "/admin/events"
    console.log(`  ${offersOk ? "ok  " : "FAIL"} sidebar Offers opens            ${new URL(page.url()).pathname}`)
    if (!offersOk) failures.push(`sidebar Offers opened ${page.url()}`)
    await ctx.close()
    if (failures.length) throw new Error(`walk failed:\n${failures.join("\n")}`)
  }

  // ── 1. The whole sidebar, every section open ──────────────────────────────
  {
    const ctx = await context(1440, 1500)
    const page = await ctx.newPage()
    await open(page, "/admin/dashboard")
    const closed = page.locator('aside button[aria-controls^="admin-sidebar-section-"][aria-expanded="false"]')
    while ((await closed.count()) > 0) await closed.first().click()
    await page.waitForTimeout(500)
    await page.mouse.move(1400, 1400)
    await shoot(page, "01-sidebar-all-sections.png", {
      title: "The sidebar: 27 links in 4 groups (was 58 in 6)",
      subtitle:
        "Real /admin/dashboard, every group opened. Pages that did the same job now sit behind one link, " +
        "with a tab switch at the top of each page (next shots). Team & Permissions and Audit Logs moved to Settings.",
      markers: [
        await markerOn(page, sidebarLink(page, "Inbox"), "One Inbox: email, client chat, texts, website chat.", {
          place: "right",
        }),
        await markerOn(page, page.locator("aside nav p", { hasText: "Coaching" }), "Coaching: the daily work.", {
          place: "right",
        }),
        await markerOn(
          page,
          page.locator('aside button[aria-controls="admin-sidebar-section-leads-sales"]'),
          "Leads & Sales: pipeline, contacts, funnels, ads.",
          { place: "right" },
        ),
        await markerOn(page, page.locator('aside button[aria-controls="admin-sidebar-section-content"]'), "Content.", {
          place: "right",
        }),
        await markerOn(page, page.locator('aside button[aria-controls="admin-sidebar-section-money"]'), "Money.", {
          place: "right",
        }),
      ],
    })
    await ctx.close()
  }

  const ctx = await context(1440, 900)
  const page = await ctx.newPage()

  // ── 2. Inbox hub on Texts ─────────────────────────────────────────────────
  await open(page, "/admin/sms")
  await page.mouse.move(1400, 880)
  await shoot(page, "02-inbox-hub-texts.png", {
    title: "Inbox: four ways people write in, one link",
    subtitle:
      "Real /admin/sms. Email, Client Chat, Texts and Website Chat were four separate sidebar links. " +
      "Each tab is still its own page and address, so old links and email links keep working.",
    markers: [
      await markerOn(page, tab(page, "Inbox", "Texts"), "The open tab: solid fill.", { place: "below" }),
      await markerOn(page, tab(page, "Inbox", "Email"), "Other tabs: plain text.", { place: "below" }),
      await markerOn(page, sidebarLink(page, "Inbox"), "The sidebar lights Inbox on any of its tabs.", {
        place: "right",
      }),
    ],
  })

  // ── 3. Hover ──────────────────────────────────────────────────────────────
  await tab(page, "Inbox", "Website Chat").hover()
  await page.waitForTimeout(300)
  await shoot(
    page,
    "03-tab-hover.png",
    {
      title: "Hover: a closed tab lights up",
      subtitle: "Pointer over Website Chat while Texts is open.",
      markers: [await markerOn(page, tab(page, "Inbox", "Website Chat"), "Hover background.", { place: "below" })],
    },
    { park: false },
  )

  // ── 4. Offers hub ─────────────────────────────────────────────────────────
  await open(page, "/admin/session-packs/products")
  await shoot(page, "04-offers-hub.png", {
    title: "Offers: everything you sell, one link",
    subtitle:
      "Real /admin/session-packs/products. Events, Session Packs, Memberships, Shop Products and Shop Orders " +
      "were five links spread over the old Business group.",
    markers: [
      await markerOn(page, tab(page, "Offers", "Session Packs"), "This page.", { place: "below" }),
      await markerOn(
        page,
        tab(page, "Offers", "Events"),
        "The sidebar's Offers link opens the first tab. Events is first because staff can open it.",
        { place: "below" },
      ),
      await markerOn(page, sidebarLink(page, "Offers"), "Money group opens itself on these pages.", {
        place: "right",
      }),
    ],
  })

  // ── 5. Ads: the renamed report ────────────────────────────────────────────
  await open(page, "/admin/ads/pipeline")
  await shoot(page, "05-ads-funnel-report.png", {
    title: "Ads: no more second 'Pipeline'",
    subtitle:
      "Real /admin/ads/pipeline. This report shared the name 'Pipeline' with the sales board. It is now " +
      "'Funnel Report'. Marketing's 'Products' (what the ads agent may advertise) is now 'Ad Products', inside Ads.",
    markers: [
      await markerOn(page, tab(page, "Ads", "Funnel Report"), "Renamed tab.", { place: "below" }),
      await markerOn(page, page.locator("main h1", { hasText: "Funnel Report" }), "Page title matches.", {
        place: "right",
      }),
      await markerOn(page, tab(page, "Ads", "Ad Products"), "Was Marketing > Products.", { place: "below" }),
    ],
  })

  // ── 6. AI Assistant: the chat no longer covers the strip ──────────────────
  await open(page, "/admin/ai-assistant")
  await page.mouse.move(1400, 880)
  const chatTop = await page.evaluate(() => {
    const el = [...document.querySelectorAll("div")].find(
      (d) => getComputedStyle(d).position === "fixed" && d.style.top,
    )
    return el ? el.getBoundingClientRect().top : null
  })
  const stripBottom = (await strip(page, "AI Assistant").boundingBox())?.y + 48
  console.log(`  ai-assistant: strip bottom ${stripBottom}, chat top ${chatTop}`)
  if (chatTop === null || chatTop < stripBottom) throw new Error("the AI chat paints over the tab strip")
  await shoot(page, "06-ai-assistant.png", {
    title: "AI Assistant: Templates and Usage are tabs",
    subtitle:
      "Real /admin/ai-assistant. The chat used to fill everything below the top bar, so it now starts below the tabs. " +
      "Templates and Usage stayed here, not in Settings: staff with AI access can open them, Settings is owner-only.",
    markers: [
      await markerOn(page, tab(page, "AI Assistant", "Templates"), "Was its own sidebar link.", { place: "below" }),
      await markerOn(page, tab(page, "AI Assistant", "Usage"), "Same.", { place: "below" }),
    ],
  })

  // ── 7. Client Chat still fits the screen ──────────────────────────────────
  await open(page, "/admin/messages")
  await page.mouse.move(1400, 880)
  const extra = await page.evaluate(() => document.documentElement.scrollHeight - window.innerHeight)
  console.log(`  messages: page is ${extra}px taller than the window`)
  await shoot(page, "07-client-chat-fits.png", {
    title: "Client Chat still fits the window",
    subtitle: `Real /admin/messages. The chat box was sized to the window, so it was shortened by the tab strip's height. Page overflow: ${Math.max(0, extra)}px.`,
    markers: [
      await markerOn(page, tab(page, "Inbox", "Client Chat"), "Notification emails still land here.", {
        place: "below",
      }),
    ],
  })

  // ── 8. Settings ───────────────────────────────────────────────────────────
  await open(page, "/admin/settings")
  const team = page.locator("main a", { hasText: "Team & Permissions" })
  await team.scrollIntoViewIfNeeded()
  await page.evaluate(() => window.scrollBy(0, 200))
  await page.waitForTimeout(400)
  await page.mouse.move(1400, 880)
  await shoot(page, "08-settings-links.png", {
    title: "Team & Permissions and Audit Logs moved to Settings",
    subtitle: "Real /admin/settings. Both are owner-only, like Settings, so nobody loses access.",
    markers: [
      await markerOn(page, team, "Was under Marketing.", { place: "right" }),
      await markerOn(page, page.locator("main a", { hasText: "Audit Logs" }), "Was under Business."),
    ],
  })

  // ── 9. Search still finds a tab by name ───────────────────────────────────
  await open(page, "/admin/dashboard")
  await page.keyboard.press("Meta+k")
  await page.waitForTimeout(500)
  await page.keyboard.type("texts")
  await page.waitForTimeout(600)
  await page.mouse.move(1400, 880)
  const result = page.getByRole("option", { name: /Texts/ })
  if ((await result.count()) === 0) throw new Error("the palette did not find Texts")
  await shoot(page, "09-search-finds-tabs.png", {
    title: "Search still finds every tab by name",
    subtitle: "Search typed 'texts'. A tab is listed under its hub's name.",
    markers: [await markerOn(page, result.first(), "Found under Inbox.", { place: "right" })],
  })
  await ctx.close()

  // ── 10. Phone width ───────────────────────────────────────────────────────
  {
    const m = await context(390, 844)
    const p = await m.newPage()
    await open(p, "/admin/shop/products")
    const sideways = await p.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)
    console.log(`  phone: page overflows sideways by ${sideways}px`)
    const s = await strip(p, "Offers").boundingBox()
    const a = await tab(p, "Offers", "Shop Products").boundingBox()
    const inView = a.x >= s.x && a.x + a.width <= s.x + s.width
    console.log(
      `  phone: open tab ${inView ? "in view" : "OUT OF VIEW"} (tab ${a.x}..${a.x + a.width}, strip ${s.x}..${s.x + s.width})`,
    )
    if (!inView) throw new Error("the open tab is scrolled out of the strip on a phone")
    await shoot(p, "10-phone-strip.png", {
      title: "Phone: the tabs scroll sideways",
      subtitle: `Real /admin/shop/products, 390px wide. Only the strip scrolls, not the page, and it opens on the current tab.`,
      markers: [
        await markerOn(p, tab(p, "Offers", "Shop Products"), "The open tab is scrolled into view.", { place: "below" }),
      ],
      scale: 2,
    })
    await m.close()
  }
} finally {
  await browser.close()
}
