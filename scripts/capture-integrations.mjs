// Photographs the Integrations page on the REAL app.
//
//   npm run dev                                   # port 3050 (or APP=http://localhost:3062)
//   node scripts/capture-integrations.mjs
//
// Read-only: signs in as the dev admin with a minted session cookie and only
// looks. DEV CLONE ONLY, and it refuses any other project ref outright.

import { mkdirSync, readFileSync, rmSync } from "node:fs"
import { chromium } from "playwright"
import { encode } from "next-auth/jwt"
import { createClient } from "@supabase/supabase-js"
import { annotate } from "./_annotate-lib.mjs"

const DEV_REF = "anjvztjiokcgiyhobknq"
const APP = process.env.APP ?? "http://localhost:3050"
const OUT = "screenshots/integrations"
const DSF = 2

const env = {}
for (const line of readFileSync(".env.local", "utf8").split("\n")) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/)
  if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, "")
}
const ref = new URL(env.NEXT_PUBLIC_SUPABASE_URL).host.split(".")[0]
if (ref !== DEV_REF) throw new Error(`DEV CLONE ONLY; refusing — env points at ${ref}`)
const supabase = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY)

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
    role: "admin",
  },
  maxAge: 24 * 60 * 60,
})

async function markerOn(page, locator, caption, { place = "left" } = {}) {
  const n = await locator.count()
  if (n === 0) {
    console.warn(`  !! MARKER TARGET NOT FOUND — caption mispositioned: "${caption}"`)
    return { x: 120, y: 120, caption }
  }
  if (n > 1) console.warn(`  !! MARKER TARGET MATCHED ${n} ELEMENTS, using the first: "${caption}"`)
  const box = await locator.first().boundingBox()
  const x = place === "right" ? box.x + box.width + 22 : place === "above" ? box.x + box.width / 2 : box.x - 22
  const y = place === "above" ? box.y - 18 : box.y + box.height / 2
  return { x: Math.round(x * DSF), y: Math.round(y * DSF), caption }
}

const HIDE_CHROME = `nextjs-portal, [aria-label="Messages"], [aria-label^="Messages,"] { display: none !important; }`

const browser = await chromium.launch()
mkdirSync(OUT, { recursive: true })
try {
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 1900 }, deviceScaleFactor: DSF })
  await ctx.addCookies([
    { name: "authjs.session-token", value: token, url: APP, httpOnly: true, sameSite: "Lax" },
    // Primary, where the dev clone's seeded data lives (else an empty seeded business).
    { name: "djp_business", value: "00000000-0000-0000-0000-000000000001", url: APP, sameSite: "Lax" },
  ])
  const page = await ctx.newPage()
  await page.goto(`${APP}/admin/integrations`, { waitUntil: "domcontentloaded", timeout: 120_000 })
  await page.waitForLoadState("networkidle", { timeout: 20_000 }).catch(() => {})
  await page.waitForTimeout(1500)
  if (!page.url().endsWith("/admin/integrations")) throw new Error(`did not land (at ${page.url()})`)
  await page.addStyleTag({ content: HIDE_CHROME })

  // Presence controls: 17 cards, the sidebar link lit, and every card's status read out.
  const tiles = page.locator("main section a, main section > div > div")
  const statuses = await page.locator("main section span.rounded-full").allTextContents()
  console.log(`  ${statuses.length} cards:`, statuses.join(", "))
  if (statuses.length !== 17) throw new Error(`expected 17 cards, saw ${statuses.length}`)
  const lit = await page.locator('aside nav a[aria-current="page"]').allTextContents()
  if (lit.join("|").trim() !== "Integrations") throw new Error(`sidebar lit ${JSON.stringify(lit)}`)
  void tiles

  const cardFor = (name) => page.locator("main section").locator("a, div.rounded-xl").filter({ hasText: name }).first()
  await page.mouse.move(4, 4)
  await page.waitForTimeout(300)

  // ATTENTION=1: run with the dev clone's gsc_oauth_broken flag set to true
  // (the operator flips it before and restores it after; this script never writes).
  if (process.env.ATTENTION) {
    const gsc = cardFor("Google Search Console")
    if (!(await gsc.textContent())?.includes("Needs attention"))
      throw new Error("GSC card does not show Needs attention")
    const raw2 = `${OUT}/.raw-02.png`
    await page.screenshot({ path: raw2 })
    const r2 = await annotate(raw2, `${OUT}/02-needs-attention.png`, {
      title: "When a connection breaks, it says so",
      subtitle:
        "Same page with the Search Console sign-in marked expired on the dev clone. The card turns red and says " +
        "what to do, and the count at the top changes.",
      markers: [
        await markerOn(page, page.locator("main p", { hasText: "working" }), "1 needs attention.", { place: "left" }),
        await markerOn(page, gsc, "Red pill and a plain next step. The card opens the reconnect screen."),
      ],
    })
    rmSync(raw2)
    console.log(`  02-needs-attention.png  ${r2.width}x${r2.height}`)
    await ctx.close()
    process.exit(0)
  }

  const raw = `${OUT}/.raw-01.png`
  await page.screenshot({ path: raw })
  const r = await annotate(raw, `${OUT}/01-integrations-page.png`, {
    title: "Integrations: every outside service in one place",
    subtitle:
      "Real /admin/integrations on the dev clone. Each card says what the service does and whether it works, " +
      "and opens the screen where it is set up. Owner only.",
    markers: [
      await markerOn(page, page.locator("aside nav a", { hasText: "Integrations" }), "New sidebar link.", {
        place: "right",
      }),
      await markerOn(
        page,
        page.locator("main p", { hasText: "working" }),
        "How many work, need attention, or are unused.",
        {
          place: "left",
        },
      ),
      await markerOn(page, cardFor("Calendly"), "Signed in from a screen: the card opens it."),
      await markerOn(page, cardFor("Stripe"), "Set on the server: shows whether it is set up, never the key."),
    ],
  })
  rmSync(raw)
  console.log(`  01-integrations-page.png  ${r.width}x${r.height}`)
  await ctx.close()
} finally {
  await browser.close()
}
