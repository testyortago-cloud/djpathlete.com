// Photographs what TEAM MEMBERS see after the page guards were matched to the
// permission registry, on the REAL app, signed in as two seeded dev staff users:
//   Marcus (Coach preset: clients, programs, schedule, form reviews; 5 assigned clients)
//   Priya  (Marketing preset: seo, blog, social, website, funnels, leads, analytics)
//
//   npm run dev                                   # port 3050 (or APP=http://localhost:3062)
//   node scripts/capture-staff-access.mjs
//
// Read-only. The session re-reads role and permissions from the database on
// every request (lib/auth.ts jwt callback), so the minted cookie carries only
// the user's id: what renders is exactly what that user holds. DEV CLONE ONLY.

import { mkdirSync, readFileSync, rmSync } from "node:fs"
import { chromium } from "playwright"
import { encode } from "next-auth/jwt"
import { createClient } from "@supabase/supabase-js"
import { annotate } from "./_annotate-lib.mjs"

const DEV_REF = "anjvztjiokcgiyhobknq"
const APP = process.env.APP ?? "http://localhost:3050"
const OUT = "screenshots/staff-access"
const DSF = 2
const MARCUS = "marcus.bell@djpathlete.demo"
const PRIYA = "priya.raman@djpathlete.demo"

const env = {}
for (const line of readFileSync(".env.local", "utf8").split("\n")) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/)
  if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, "")
}
const ref = new URL(env.NEXT_PUBLIC_SUPABASE_URL).host.split(".")[0]
if (ref !== DEV_REF) throw new Error(`DEV CLONE ONLY; refusing — env points at ${ref}`)
const supabase = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY)

async function staff(email) {
  const { data } = await supabase
    .from("users")
    .select("id, email, first_name, last_name, role")
    .eq("email", email)
    .single()
  if (data?.role !== "staff") throw new Error(`${email} is not a staff user`)
  return data
}
const marcus = await staff(MARCUS)
const priya = await staff(PRIYA)

// One client Marcus is assigned and one he is not, both on the Primary business.
const { data: links } = await supabase.from("team_member_clients").select("client_id").eq("staff_user_id", marcus.id)
const assigned = (links ?? []).map((l) => l.client_id)
if (assigned.length === 0) throw new Error("Marcus has no assigned clients")
const { data: others } = await supabase
  .from("users")
  .select("id")
  .eq("role", "client")
  .not("id", "in", `(${assigned.join(",")})`)
  .limit(1)
const unassigned = others?.[0]?.id
if (!unassigned) throw new Error("no unassigned client found")

async function contextFor(user) {
  const token = await encode({
    secret: env.NEXTAUTH_SECRET,
    salt: "authjs.session-token",
    token: {
      id: user.id,
      sub: user.id,
      email: user.email,
      name: `${user.first_name} ${user.last_name}`,
      role: "staff",
    },
    maxAge: 24 * 60 * 60,
  })
  const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: DSF })
  await ctx.addCookies([
    { name: "authjs.session-token", value: token, url: APP, httpOnly: true, sameSite: "Lax" },
    { name: "djp_business", value: "00000000-0000-0000-0000-000000000001", url: APP, sameSite: "Lax" },
  ])
  return ctx
}

async function markerOn(page, locator, caption, { place = "left" } = {}) {
  const n = await locator.count()
  if (n === 0) {
    console.warn(`  !! MARKER TARGET NOT FOUND — caption mispositioned: "${caption}"`)
    return { x: 120, y: 120, caption }
  }
  if (n > 1) console.warn(`  !! MARKER TARGET MATCHED ${n} ELEMENTS, using the first: "${caption}"`)
  const box = await locator.first().boundingBox()
  const x = place === "right" ? box.x + box.width + 22 : place === "below" ? box.x + box.width / 2 : box.x - 22
  const y = place === "below" ? box.y + box.height + 18 : box.y + box.height / 2
  return { x: Math.round(x * DSF), y: Math.round(y * DSF), caption }
}

async function open(page, path, { expectPath = path } = {}) {
  await page.goto(`${APP}${path}`, { waitUntil: "domcontentloaded", timeout: 120_000 })
  await page.waitForLoadState("networkidle", { timeout: 20_000 }).catch(() => {})
  await page.waitForTimeout(1500)
  const at = new URL(page.url()).pathname
  if (at !== expectPath) throw new Error(`expected ${expectPath}, landed on ${at}`)
  // The Next.js dev badge only. The chat dock is NOT hidden: shot 1 proves it is absent.
  await page.addStyleTag({ content: "nextjs-portal { display: none !important; }" })
}

async function shoot(page, name, opts) {
  await page.mouse.move(4, 4)
  await page.waitForTimeout(300)
  const raw = `${OUT}/.raw-${name}`
  await page.screenshot({ path: raw })
  const r = await annotate(raw, `${OUT}/${name}`, opts)
  rmSync(raw)
  console.log(`  ${name}  ${r.width}x${r.height}`)
}

const browser = await chromium.launch()
mkdirSync(OUT, { recursive: true })
try {
  // ── Marcus ────────────────────────────────────────────────────────────────
  const m = await contextFor(marcus)
  const page = await m.newPage()

  await open(page, "/admin/schedule")
  // Staff no longer get a client-chat dock: it used to open a thread naming them as the client.
  const dock = await page.locator('[aria-label="Messages"], [aria-label^="Messages,"]').count()
  console.log(`  messaging dock for staff: ${dock}`)
  if (dock !== 0) throw new Error("the client-chat dock still mounts for staff")
  const nav = await page.locator("aside nav a").allTextContents()
  console.log("  Marcus's sidebar:", nav.map((t) => t.trim()).join(", "))
  await shoot(page, "01-coach-opens-schedule.png", {
    title: "A coach on the team can now open Schedule",
    subtitle:
      "Real /admin/schedule signed in as Marcus (Coach: clients, programs, schedule, form reviews). Before, Schedule, " +
      "Attendance, Session Packs and 16 other pages sent team members back to the sign-in page even though their " +
      "permissions said yes.",
    markers: [
      await markerOn(
        page,
        page.locator("main nav[aria-label] a", { hasText: "Sessions" }),
        "Opens instead of bouncing.",
        {
          place: "below",
        },
      ),
      await markerOn(
        page,
        page.locator("aside nav"),
        "Only what his permissions allow. No Inbox: he has no inbox access.",
        {
          place: "right",
        },
      ),
    ],
  })

  await open(page, `/admin/clients/${assigned[0]}/performance`)
  await shoot(page, "02-coach-assigned-client.png", {
    title: "His own client's performance page opens",
    subtitle:
      "Real /admin/clients/<id>/performance for a client assigned to Marcus. Logging a test, session, injury or goal " +
      "here now saves to the client; before, a team member's entry was silently saved under their own account.",
    markers: [await markerOn(page, page.locator("main h1").first(), "An assigned client.", { place: "right" })],
  })

  await page.goto(`${APP}/admin/clients/${unassigned}/performance`, { waitUntil: "domcontentloaded" })
  await page.waitForTimeout(1500)
  await page.addStyleTag({ content: "nextjs-portal { display: none !important; }" })
  const notFound = await page.getByText(/doesn.t exist|not found/i).count()
  console.log(`  unassigned client shows not-found: ${notFound > 0}`)
  if (notFound === 0) throw new Error("an unassigned client's page did not 404")
  await shoot(page, "03-coach-unassigned-client.png", {
    title: "Another coach's client stays closed",
    subtitle:
      "Same page for a client NOT assigned to Marcus: not found, exactly as the client's main page already did. " +
      "The save routes refuse the same way (403).",
    markers: [await markerOn(page, page.getByText(/doesn.t exist|not found/i).first(), "Not his client.")],
  })
  await m.close()

  // ── Priya ─────────────────────────────────────────────────────────────────
  const p = await contextFor(priya)
  const pp = await p.newPage()
  await open(pp, "/admin/integrations/gsc")
  const ownerButtons = await pp.getByRole("button", { name: "Disconnect" }).count()
  const connect = await pp.getByRole("link", { name: "Connect Google Search Console" }).count()
  console.log(`  Priya sees Disconnect: ${ownerButtons}, Connect: ${connect}`)
  if (ownerButtons + connect !== 0) throw new Error("staff can see the Search Console connect controls")
  await shoot(pp, "04-marketing-search-console.png", {
    title: "Marketing sees Search Console data, not the controls",
    subtitle:
      "Real /admin/integrations/gsc signed in as Priya (Marketing). The page used to bounce her. She now sees the " +
      "search data, but Connect and Disconnect, which replace or drop the site's one Google sign-in, are the owner's.",
    markers: [await markerOn(pp, pp.locator("main h1").first(), "Opens for SEO permission.", { place: "right" })],
  })
  await p.close()
} finally {
  await browser.close()
}
