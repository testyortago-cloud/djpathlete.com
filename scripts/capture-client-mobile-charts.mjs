// Real-app capture: the client-side charts on a 360px phone, before and after the mobile fixes.
//
// DEV CLONE ONLY. Writes nothing itself. Needs, on the clone: Felix's readiness check-ins in the last
// 30 days (tmp/seed-readiness.mjs) and Jonah's two tracked lifts (tmp/seed-tracked.mjs), or the
// readiness chart and the Key Lifts cards have nothing to draw.
//
// Run (dev server on 3051): node scripts/capture-client-mobile-charts.mjs before|after
import { mkdirSync } from "node:fs"
import { chromium } from "playwright"
import dotenv from "dotenv"
import { createClient } from "@supabase/supabase-js"
import { encode } from "next-auth/jwt"
import { annotate } from "./_annotate-lib.mjs"

const env = dotenv.config({ path: ".env.local", quiet: true }).parsed
if (new URL(env.NEXT_PUBLIC_SUPABASE_URL).hostname !== "anjvztjiokcgiyhobknq.supabase.co")
  throw Error("Development clone only: .env.local must point at anjvztjiokcgiyhobknq")
const db = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY)

const APP = process.env.APP_URL ?? "http://localhost:3051"
const PHASE = process.argv[2]
if (!["before", "after"].includes(PHASE)) throw Error("usage: before|after")
const OUT = "screenshots/client-mobile"
const RAW = `${OUT}/raw`
mkdirSync(RAW, { recursive: true })
const PRIMARY = "00000000-0000-0000-0000-000000000001"
const W = 360
const H = 780
const DSF = 2

const SHOTS = [
  {
    n: "01",
    who: "jonah.petrov@djpathlete.demo",
    path: "/client/progress",
    card: "h3:has-text('Banded shoulder')",
    title: { before: "BEFORE: Key Lifts run off the phone", after: "AFTER: Key Lifts fit the phone" },
    marks: {
      before: [
        [
          "edge",
          "The card is wider than the screen. The name, the PR badge and the latest dates are cut off on the right.",
        ],
        [".recharts-area-area", "The chart fill is solid grey. The fade from dark to light never loads."],
      ],
      after: [
        ["span:text-is('PR')", "The card fits. A long name ends in '…' and the PR badge is back.", "below"],
        [".recharts-area-area", "The chart fades from dark to light, as designed."],
        ["lastTick", "Every date shows, up to the latest one."],
      ],
    },
  },
  {
    n: "02",
    who: "felix.boateng@djpathlete.demo",
    path: "/client/snapshot",
    card: "text=Athlete profile",
    title: { before: "BEFORE: radar labels are cut off", after: "AFTER: every radar label fits" },
    marks: {
      before: [
        [
          ".recharts-polar-angle-axis-tick:has-text('Mobility')",
          "'Mobility' and 'Power' are cut off at the card edge.",
        ],
        [".recharts-polar-radius-axis", "The 0 to 100 numbers sit on top of each other."],
      ],
      after: [
        [".recharts-polar-angle-axis-tick:has-text('Mobility')", "All five labels fit inside the card."],
        [".recharts-radar-polygon", "The stacked numbers are gone. Tap a corner to see its score."],
      ],
    },
  },
  {
    n: "03",
    who: "felix.boateng@djpathlete.demo",
    path: "/client/performance/back_squat_1rm",
    card: "text=history (kg)",
    title: { before: "BEFORE: newest result cut in half", after: "AFTER: newest result shows in full" },
    marks: {
      before: [
        ["lastDot", "The newest result is cut in half by the edge of the chart."],
        ["yAxis", "Large numbers and a wide side column leave less room for the line."],
      ],
      after: [
        ["lastDot", "The newest result shows in full."],
        ["yAxis", "Smaller labels and a narrow side column give the line more room."],
      ],
    },
  },
  {
    n: "04",
    who: "felix.boateng@djpathlete.demo",
    path: "/client/readiness/history",
    card: "text=Readiness score",
    title: { before: "BEFORE: today's check-in cut in half", after: "AFTER: today's check-in shows in full" },
    marks: {
      before: [
        ["lastDot", "Today's score is cut in half at the right edge."],
        ["xAxis", "Only four dates fit, in large type."],
      ],
      after: [
        ["lastDot", "Today's score shows in full."],
        ["xAxis", "Six dates fit, spaced apart."],
      ],
    },
  },
  {
    n: "05",
    who: "felix.boateng@djpathlete.demo",
    path: "/client/training/history",
    card: "text=Daily load",
    title: { before: "BEFORE: dates crowd each other", after: "AFTER: dates are spaced out" },
    marks: {
      before: [["xAxis", "The dates almost touch, and the last one reaches the card edge."]],
      after: [["xAxis", "Smaller dates with clear space between them."]],
    },
  },
  {
    n: "06",
    who: "felix.boateng@djpathlete.demo",
    path: "/client/programs/f9bd9186-6e76-4088-99c2-7a9a582dd620",
    card: "p.capitalize.truncate",
    title: { before: "BEFORE: level reads 'Beginn…'", after: "AFTER: the full level shows" },
    marks: {
      before: [["p.capitalize.truncate", "The level is cut to 'Beginn…'."]],
      after: [["p.capitalize.truncate", "The full word fits. 'Intermediate' fits too on phones 360px and wider."]],
    },
  },
]

const sessionFor = async (email) => {
  const { data: u } = await db.from("users").select("id,email,first_name,last_name,role").eq("email", email).single()
  if (u?.role !== "client") throw Error(`${email} is not a client on the clone`)
  return encode({
    secret: env.NEXTAUTH_SECRET,
    salt: "authjs.session-token",
    token: { id: u.id, sub: u.id, email: u.email, name: `${u.first_name} ${u.last_name}`, role: "client" },
    maxAge: 60 * 60,
  })
}

const browser = await chromium
  .launch({ channel: "chrome", headless: true })
  .catch(() => chromium.launch({ headless: true }))
const failures = []
try {
  for (const s of SHOTS) {
    const ctx = await browser.newContext({
      viewport: { width: W, height: H },
      deviceScaleFactor: DSF,
      isMobile: true,
      hasTouch: true,
    })
    await ctx.addCookies([
      { name: "authjs.session-token", value: await sessionFor(s.who), url: APP, httpOnly: true, sameSite: "Lax" },
      { name: "djp_business", value: PRIMARY, url: APP },
    ])
    const page = await ctx.newPage()
    const sess = await (await page.goto(`${APP}/api/auth/session`)).json()
    if (sess?.user?.email !== s.who) throw Error(`session not held for ${s.who}`)
    await page.goto(`${APP}${s.path}`, { waitUntil: "load", timeout: 180000 })
    await page.waitForLoadState("networkidle", { timeout: 20000 }).catch(() => {})
    await page.addStyleTag({ content: "nextjs-portal{display:none!important}" }).catch(() => {})
    const card = page.locator(s.card).first()
    await card.waitFor({ timeout: 30000 })
    // Put the subject just under the sticky header, clear of the bottom bar and Messages dock.
    await card.evaluate((el) => {
      el.scrollIntoView({ block: "start" })
      window.scrollBy(0, -78)
    })
    await page.waitForTimeout(1800) // recharts' 1.5s draw-in animation
    await page.mouse.move(0, 0)

    // Returns the target's box. Chart keys look inside the FIRST chart on the page only.
    const box = async (key) => {
      if (key === "edge") {
        const b = await card.boundingBox()
        return { x: W - 2, y: b.y + 40, width: 0, height: 0 }
      }
      // Chart keys: boxes read straight from the DOM of the FIRST chart (Playwright's locator did not
      // match recharts' SVG axis labels).
      const chartSel =
        {
          lastDot: ".recharts-line-dots circle, .recharts-reference-dot circle, .recharts-area-dots circle",
          // recharts 3.7 puts the axis name in a class like "...-tick-labels recharts-xAxis..."; match loosely.
          lastTick: "[class*='xAxis'] .recharts-cartesian-axis-tick-value",
          xAxis: "[class*='xAxis'] .recharts-cartesian-axis-tick-value",
          yAxis: "[class*='yAxis'] .recharts-cartesian-axis-tick-value",
        }[key] ?? (key.startsWith(".recharts") && !key.includes(":has-text") ? key : null)
      if (chartSel) {
        return page.evaluate(
          ([sel, k]) => {
            const root = document.querySelector(".recharts-wrapper")
            const boxes = [...(root?.querySelectorAll(sel) ?? [])]
              .map((e) => e.getBoundingClientRect())
              .filter((r) => r.width || r.height)
              .map((r) => ({ x: r.x, y: r.y, width: r.width, height: r.height }))
            if (!boxes.length) return null
            if (k === "lastDot" || k === "lastTick") return boxes.sort((a, b) => a.x - b.x).at(-1)
            return k === "xAxis" || k === "yAxis" ? boxes[Math.floor(boxes.length / 2)] : boxes[0]
          },
          [chartSel, key],
        )
      }
      return page
        .locator(key)
        .first()
        .boundingBox({ timeout: 5000 })
        .catch(() => null)
    }
    const markers = []
    for (const [key, caption, place = key === "lastDot" || key === "lastTick" ? "above" : "left"] of s.marks[PHASE]) {
      const b = await box(key)
      if (!b) {
        console.warn(`WARN ${s.n} ${PHASE}: no element for marker "${key}" -- marker skipped`)
        failures.push(`${s.n}:${key}`)
        continue
      }
      // Sit BESIDE the target (left of it, or right when there is no room), never on top of it.
      let x = place === "left" ? b.x - 20 : b.x + b.width / 2
      if (x < 16) x = b.x + b.width + 20
      if (key === "edge") x = W - 16
      const y = place === "above" ? b.y - 18 : place === "below" ? b.y + b.height + 18 : b.y + b.height / 2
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
      subtitle: `${s.path.replace(/\/[0-9a-f-]{36}$/, "/<id>")} · 360px phone · ${s.who.split("@")[0].replace(".", " ")}`,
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
