// Photographs the Clients / Leads switch on the REAL /admin/clients page.
//
//   npm run dev                                   # port 3050
//   node scripts/capture-clients-leads-split.mjs
//
// Read-only: it signs in as the dev admin with a minted session cookie and only
// looks. DEV CLONE ONLY, and it refuses any other project ref outright.

import { mkdirSync, readdirSync, existsSync, readFileSync, rmSync } from "node:fs"
import { join } from "node:path"
import { chromium } from "playwright"
import { encode } from "next-auth/jwt"
import { createClient } from "@supabase/supabase-js"
import { annotate } from "./_annotate-lib.mjs"

const DEV_REF = "anjvztjiokcgiyhobknq"
const APP = process.env.APP ?? "http://localhost:3050"
const OUT = "screenshots/clients-leads-split"
const WIDTH = 1440
const HEIGHT = 900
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

// place: "left" (default) | "right" | "above" — pick the side that covers nothing the caption is about.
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
  const x = place === "right" ? box.x + box.width + 22 : place === "above" ? box.x + box.width / 2 : box.x - 22
  const y = place === "above" ? box.y - 18 : box.y + box.height / 2
  return { x: Math.round((x + dx) * DSF), y: Math.round(y * DSF), caption }
}

const HIDE_CHROME = `nextjs-portal, [aria-label="Messages"], [aria-label^="Messages,"],
  [class*="intercom"], [id*="intercom"] { display: none !important; }`

async function shoot(page, name, opts) {
  const raw = `${OUT}/.raw-${name}`
  await page.screenshot({ path: raw })
  const r = await annotate(raw, `${OUT}/${name}`, opts)
  rmSync(raw)
  console.log(`  ${name}  ${r.width}x${r.height}`)
}

const browser = await launchChromium()
mkdirSync(OUT, { recursive: true })

try {
  const ctx = await browser.newContext({ viewport: { width: WIDTH, height: HEIGHT }, deviceScaleFactor: DSF })
  await ctx.addCookies([{ name: "authjs.session-token", value: token, url: APP, httpOnly: true, sameSite: "Lax" }])
  const page = await ctx.newPage()
  await page.goto(`${APP}/admin/clients`, { waitUntil: "domcontentloaded" })
  await page.waitForLoadState("networkidle").catch(() => {})
  await page.waitForTimeout(2500)
  if (!page.url().includes("/admin/clients")) throw new Error(`admin session did not land (at ${page.url()})`)
  await page.addStyleTag({ content: HIDE_CHROME })

  const clientsTab = page.getByRole("tab", { name: /^Clients/ })
  const leadsTab = page.getByRole("tab", { name: /^Leads/ })
  const rows = page.locator("tbody tr")

  // Clients view: no row may say "lead".
  const clientStatuses = await rows.locator("td:nth-child(4)").allTextContents()
  console.log("  clients view statuses:", [...new Set(clientStatuses)])
  if (clientStatuses.some((s) => /lead/i.test(s))) throw new Error("a lead is showing in the Clients view")
  if (clientStatuses.length === 0) throw new Error("Clients view is empty — presence control failed")
  await page.mouse.move(4, 4)
  await shoot(page, "01-clients-view.png", {
    title: "Clients and leads are now separate",
    subtitle:
      "The real /admin/clients page. It opens on Clients: people with an account. " +
      "Leads (form, inquiry or checkout, no account yet) are no longer mixed into this list or its totals.",
    markers: [
      await markerOn(page, clientsTab, "The open view. The number is how many clients match."),
      await markerOn(page, leadsTab, "Click to see leads. They have their own count.", { place: "right" }),
      await markerOn(page, page.locator("p.text-muted-foreground", { hasText: /^Clients$/ }), "This total no longer counts leads."),
      await markerOn(page, page.locator("p.text-muted-foreground", { hasText: /^Leads$/ }), "Leads get their own total."),
    ],
  })

  // Hover on the closed tab, to check it reacts.
  await leadsTab.hover()
  await page.waitForTimeout(300)
  await shoot(page, "02-hover-leads-tab.png", {
    title: "Hover: the closed tab lights up",
    subtitle: "Pointer over Leads while Clients is open.",
    markers: [await markerOn(page, leadsTab, "Hover background on the closed tab.", { place: "right" })],
  })

  // Leads view: every row says "lead", each has Invite, the URL remembers it.
  await leadsTab.click()
  await page.waitForTimeout(400)
  const leadStatuses = await rows.locator("td:nth-child(4)").allTextContents()
  console.log("  leads view statuses:", [...new Set(leadStatuses)], "url:", page.url())
  if (leadStatuses.length === 0) throw new Error("Leads view is empty — presence control failed")
  if (leadStatuses.some((s) => !/lead/i.test(s))) throw new Error("a non-lead is showing in the Leads view")
  if (!page.url().includes("view=leads")) throw new Error("the URL did not keep ?view=leads")
  await page.mouse.move(4, 4)
  await shoot(page, "03-leads-view.png", {
    title: "Leads view",
    subtitle:
      "Only people with no account yet. Each one has an Invite button to send a sign-up link. " +
      "The address bar keeps ?view=leads, so Back from a lead's page returns here.",
    markers: [
      await markerOn(page, leadsTab, "Leads is open.", { place: "right" }),
      await markerOn(page, page.getByRole("columnheader", { name: "Added" }), "Shows when the lead came in.", {
        place: "above",
      }),
      await markerOn(page, page.getByRole("button", { name: /Invite/ }).first(), "Send this lead a sign-up link.", {
        place: "above",
      }),
    ],
  })

  // Reload on ?view=leads must reopen Leads.
  await page.reload({ waitUntil: "domcontentloaded" })
  await page.waitForLoadState("networkidle").catch(() => {})
  await page.waitForTimeout(1500)
  if ((await leadsTab.getAttribute("aria-selected")) !== "true") throw new Error("reload on ?view=leads opened Clients")
  console.log("  reload on ?view=leads reopens Leads: ok")

  // A search with no match in Leads.
  await page.addStyleTag({ content: HIDE_CHROME })
  await page.getByPlaceholder("Search leads...").fill("zzzz")
  await page.waitForTimeout(300)
  await page.mouse.move(4, 4)
  await shoot(page, "04-leads-no-match.png", {
    title: "No match",
    subtitle: "A search that finds nothing. Both counts drop to 0, so it is clear the person is in neither list.",
    markers: [await markerOn(page, page.getByText("No leads found matching your filters."), "Empty message names the view.")],
  })

  await ctx.close()
} finally {
  await browser.close()
}
