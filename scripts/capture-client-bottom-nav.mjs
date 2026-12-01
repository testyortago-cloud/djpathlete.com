// Real-app capture: the client app's bottom tab bar on a 360px phone, before and after the open tab got the
// desktop sidebar's solid highlight. Writes nothing to the database. DEV CLONE ONLY (refuses anything else).
//
// Run (dev server on 3051): node scripts/capture-client-bottom-nav.mjs before|after|pair
//   before: run with the old ClientLayout.tsx in place (e.g. git stash), after: with the new one,
//   pair: joins each before/after into one side-by-side image.
import { mkdirSync } from "node:fs"
import { chromium } from "playwright"
import dotenv from "dotenv"
import { createClient } from "@supabase/supabase-js"
import { encode } from "next-auth/jwt"
import { annotate, sideBySide } from "./_annotate-lib.mjs"

const OUT = "screenshots/client-bottom-nav"
const RAW = `${OUT}/raw`
const PHASE = process.argv[2]
if (!["before", "after", "pair"].includes(PHASE)) throw Error("usage: before|after|pair")

const SHOTS = [
  {
    n: "01",
    path: "/client/dashboard",
    heading: "1. Dashboard: the open tab",
    title: { before: "BEFORE: which tab is open?", after: "AFTER: the open tab is filled in" },
    marks: {
      before: [["nav.fixed a:has-text('Dashboard')", "Only the word turns a little darker. It is hard to see which page you are on."]],
      after: [["nav.fixed a:has-text('Dashboard')", "The open tab is filled in dark blue, like the menu on a computer."]],
    },
  },
  {
    n: "02",
    path: "/client/achievements",
    heading: "2. A page under More",
    title: { before: "BEFORE: More barely changes", after: "AFTER: More is filled in" },
    marks: {
      before: [["nav.fixed button:has-text('More')", "You are on a page from the More menu, but More looks almost the same."]],
      after: [["nav.fixed button:has-text('More')", "More is filled in, so you know the page you are on is in that menu."]],
    },
  },
  {
    n: "03",
    path: "/client/achievements",
    openMore: true,
    heading: "3. The More menu",
    title: { before: "BEFORE: a pale tint", after: "AFTER: the same fill as the computer menu" },
    marks: {
      before: [["[role=dialog] a:has-text('Achievements')", "The page you are on has a pale tint that is easy to miss."]],
      after: [["[role=dialog] a:has-text('Achievements')", "The page you are on is filled in dark blue, as on a computer."]],
    },
  },
]

if (PHASE === "pair") {
  for (const s of SHOTS) {
    const out = `${OUT}/${s.n}-before-after.png`
    const { width, height } = await sideBySide(`${OUT}/${s.n}-before.png`, `${OUT}/${s.n}-after.png`, out, {
      heading: s.heading,
      subtitle: "Same page, same account on a 360px phone. Left: before. Right: after.",
    })
    console.log(`${out} ${width}x${height}`)
  }
  process.exit(0)
}

const env = dotenv.config({ path: ".env.local", quiet: true }).parsed
if (new URL(env.NEXT_PUBLIC_SUPABASE_URL).hostname !== "anjvztjiokcgiyhobknq.supabase.co")
  throw Error("Development clone only: .env.local must point at anjvztjiokcgiyhobknq")
const db = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY)
const APP = process.env.APP_URL ?? "http://localhost:3051"
const WHO = "felix.boateng@djpathlete.demo"
const W = 360
const H = 780
const DSF = 2
mkdirSync(RAW, { recursive: true })

const { data: u } = await db.from("users").select("id,email,first_name,last_name,role").eq("email", WHO).single()
if (u?.role !== "client") throw Error(`${WHO} is not a client on the clone`)
const session = await encode({
  secret: env.NEXTAUTH_SECRET,
  salt: "authjs.session-token",
  token: { id: u.id, sub: u.id, email: u.email, name: `${u.first_name} ${u.last_name}`, role: "client" },
  maxAge: 60 * 60,
})

const browser = await chromium
  .launch({ channel: "chrome", headless: true })
  .catch(() => chromium.launch({ headless: true }))
const failures = []
try {
  for (const s of SHOTS) {
    const ctx = await browser.newContext({ viewport: { width: W, height: H }, deviceScaleFactor: DSF, isMobile: true, hasTouch: true })
    await ctx.addCookies([
      { name: "authjs.session-token", value: session, url: APP, httpOnly: true, sameSite: "Lax" },
      { name: "djp_business", value: "00000000-0000-0000-0000-000000000001", url: APP },
    ])
    const page = await ctx.newPage()
    await page.goto(`${APP}${s.path}`, { waitUntil: "load", timeout: 180000 })
    if (!page.url().includes(s.path)) throw Error(`${s.n}: landed on ${page.url()}, not ${s.path}`)
    await page.waitForLoadState("networkidle", { timeout: 20000 }).catch(() => {})
    await page.addStyleTag({ content: "nextjs-portal{display:none!important}" }).catch(() => {})
    if (s.openMore) {
      await page.locator("nav.fixed button:has-text('More')").click()
      await page.locator("[role=dialog]").waitFor()
    }
    await page.waitForTimeout(800)
    await page.mouse.move(0, 0)

    const markers = []
    for (const [sel, caption] of s.marks[PHASE]) {
      const b = await page.locator(sel).first().boundingBox({ timeout: 5000 }).catch(() => null)
      if (!b) {
        console.warn(`WARN ${s.n} ${PHASE}: no element for "${sel}" -- marker skipped`)
        failures.push(`${s.n}:${sel}`)
        continue
      }
      // Beside the target, never on it: above a bottom tab, to the right of a menu row's label.
      const inNav = sel.startsWith("nav.fixed")
      const x = inNav ? b.x + b.width / 2 : b.x + b.width - 30
      const y = inNav ? b.y - 22 : b.y + b.height / 2
      markers.push({
        x: Math.round(Math.min(Math.max(x, 16), W - 16) * DSF),
        y: Math.round(Math.min(Math.max(y, 16), H - 16) * DSF),
        caption,
      })
    }
    const raw = `${RAW}/${s.n}-${PHASE}.png`
    await page.screenshot({ path: raw })
    await annotate(raw, `${OUT}/${s.n}-${PHASE}.png`, {
      title: s.title[PHASE],
      subtitle: `${s.path} · 360px phone · felix boateng`,
      markers,
      scale: 1.5,
    })
    console.log(`${s.n}-${PHASE}: ${markers.length} markers`)
    await ctx.close()
  }
} finally {
  await browser.close()
}
if (failures.length) {
  console.error(`MISSING MARKERS: ${failures.join(", ")}`)
  process.exit(1)
}
