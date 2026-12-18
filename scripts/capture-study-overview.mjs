// Captures the top block of a course page on the REAL dev app.
//
//   npm run dev        # port 3050, from the study worktree
//   node scripts/capture-study-overview.mjs cost     # P3.2: a course with no overview yet, and the box with the cost
//   node scripts/capture-study-overview.mjs switch   # P3.3: the switch on Overview and on Listen, wide and on a phone
//
// LIGHT ONLY (admin). DEV CLONE ONLY. Read-only: opens the box and presses Cancel; it can start nothing.

import { mkdirSync, existsSync, readdirSync, readFileSync, rmSync } from "node:fs"
import { join } from "node:path"
import { chromium } from "playwright"
import { annotate } from "./_annotate-lib.mjs"

const DEV_REF = "anjvztjiokcgiyhobknq"
const APP = process.env.APP ?? "http://localhost:3050"
const SHOTS = process.argv[2]
if (!["cost", "switch"].includes(SHOTS)) throw new Error('Say which shots: "cost" or "switch"')
const OUT = SHOTS === "cost" ? "screenshots/study-p3.2" : "screenshots/study-p3.3"
const DSF = 2
const BUSINESS = process.env.STUDY_BUSINESS ?? "95ea4120-dc97-4faf-a0f3-20eb7f9959e5"
const COURSE = process.env.STUDY_COURSE ?? "5fe59ad0-4e42-422e-baa7-dff9a0574ba8"

const env = {}
for (const line of readFileSync(".env.local", "utf8").split("\n")) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/)
  if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, "")
}
if (new URL(env.NEXT_PUBLIC_SUPABASE_URL).host.split(".")[0] !== DEV_REF) throw new Error("DEV CLONE ONLY")

async function launchChromium() {
  try {
    return await chromium.launch()
  } catch (err) {
    const cache = join(process.env.HOME ?? "", "Library/Caches/ms-playwright")
    const shells = existsSync(cache)
      ? readdirSync(cache)
          .filter((d) => d.startsWith("chromium_headless_shell-"))
          .sort()
          .reverse()
      : []
    for (const s of shells) {
      const exe = join(cache, s, "chrome-headless-shell-mac-arm64", "chrome-headless-shell")
      if (existsSync(exe)) return chromium.launch({ executablePath: exe })
    }
    throw err
  }
}

// Above the element's middle, or just before its left edge, so the marker never covers the label it points at.
async function markerOn(locator, caption, { before = false } = {}) {
  const n = await locator.count()
  if (n === 0) {
    console.warn(`  !! MARKER TARGET NOT FOUND: "${caption.slice(0, 60)}"`)
    return { x: 100, y: 100, caption }
  }
  if (n > 1) console.warn(`  !! MARKER MATCHED ${n}, using first: "${caption.slice(0, 60)}"`)
  const box = await locator.first().boundingBox()
  if (!box) {
    console.warn(`  !! MARKER HAS NO BOX: "${caption.slice(0, 60)}"`)
    return { x: 100, y: 100, caption }
  }
  if (before) return { x: Math.round((box.x - 24) * DSF), y: Math.round((box.y + box.height / 2) * DSF), caption }
  return { x: Math.round((box.x + box.width / 2) * DSF), y: Math.round((box.y - 16) * DSF), caption }
}

async function costShots(page, block, make) {
  await page.mouse.move(4, 4)
  await page.waitForTimeout(400)
  await page.screenshot({ path: `${OUT}/.raw-01.png` })
  await annotate(`${OUT}/.raw-01.png`, `${OUT}/01-no-overview-yet.png`, {
    title: "A course with no overview yet",
    subtitle: "The new Overview block sits above the modules. Nothing is written until you ask for it.",
    markers: [
      await markerOn(block.getByText(/A short summary/), "What the overview will be.", { before: true }),
      await markerOn(make, "Opens a box that shows the cost first."),
    ],
  })
  console.log("  01 done")

  await make.click()
  const dialog = page.getByRole("dialog")
  const cost = dialog.getByText(/^This will cost/)
  await cost.waitFor({ timeout: 30000 })
  console.log(`  ${await cost.textContent()}`)
  await page.waitForTimeout(400)
  await page.screenshot({ path: `${OUT}/.raw-02.png` })
  await annotate(`${OUT}/.raw-02.png`, `${OUT}/02-cost-first.png`, {
    title: "The cost is shown before anything is spent",
    subtitle: "Worked out from this course's own files.",
    markers: [
      await markerOn(cost, "About what this course's overview will cost.", { before: true }),
      await markerOn(dialog.getByText(/not been read yet/), "Files that will be missing from it.", { before: true }),
      await markerOn(dialog.getByRole("button", { name: "Make overview" }), "Only this button starts it."),
    ],
  })
  await dialog.getByRole("button", { name: "Cancel" }).click()
  await dialog.waitFor({ state: "detached" })
  console.log("  02 done (closed with Cancel, nothing started)")
}

async function switchShots(page, block, make) {
  const tab = (name) => block.getByRole("tab", { name })
  const shoot = async (file, opts) => {
    await page.mouse.move(4, 4)
    await page.waitForTimeout(400)
    const raw = `${OUT}/.raw-${file}`
    await page.screenshot({ path: raw })
    await annotate(raw, `${OUT}/${file}`, {
      ...opts,
      markers: await Promise.all(opts.markers.map((m) => markerOn(...m))),
    })
    console.log(`  ${file} done`)
  }
  const soon = block.getByRole("tabpanel")
  const before = { before: true }

  await shoot("01-switch-on-overview.png", {
    title: "Four ways to study a course",
    subtitle: "The open one is dark. Overview works now.",
    markers: [
      [tab("Overview"), "The open tab.", before],
      [tab("Listen"), "Press another to switch to it."],
      [make, "Belongs to Overview only. It shows the cost first."],
    ],
  })
  await tab("Listen").click()
  await shoot("02-listen-coming-soon.png", {
    title: "The other three are coming",
    subtitle: "Report, Listen and Slides each say what they will be.",
    markers: [
      [tab("Listen"), "Listen is open now."],
      [soon, "What it will be.", before],
    ],
  })

  await page.setViewportSize({ width: 390, height: 844 })
  await tab("Overview").click()
  const phone = { scale: 1.5 }
  await block.evaluate((el) => window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 110))
  await shoot("03-phone-overview.png", {
    ...phone,
    title: "On a phone",
    subtitle: "Two by two, so every name fits.",
    markers: [
      [tab("Overview"), "The open tab.", before],
      [make, "Shows the cost first.", before],
    ],
  })
  await tab("Listen").click()
  await shoot("04-phone-listen.png", {
    ...phone,
    title: "On a phone: Listen",
    subtitle: "Coming soon.",
    markers: [[tab("Listen"), "Listen is open now.", before]],
  })
}

const browser = await launchChromium()
const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: DSF })
mkdirSync(OUT, { recursive: true })

try {
  const p0 = await ctx.newPage()
  await p0.goto(`${APP}/api/dev/login?callbackUrl=/admin/dashboard`, { waitUntil: "domcontentloaded" })
  await p0.waitForTimeout(2500)
  if (!p0.url().includes("/admin")) throw new Error(`dev-login did not reach /admin (at ${p0.url()})`)
  await p0.close()
  await ctx.addCookies([{ name: "djp_business", value: BUSINESS, url: APP }])
  const page = await ctx.newPage()
  await page.goto(`${APP}/admin/study/courses/${COURSE}`, { waitUntil: "networkidle" })
  await page.getByText("All courses").first().waitFor({ timeout: 30000 })
  await page.addStyleTag({ content: `nextjs-portal, [data-nextjs-toast] { display: none !important; }` })

  // Nothing may be started from here: a POST to the generate route is stopped before it leaves the browser.
  await page.route("**/api/admin/study/courses/*/generate*", (route) => {
    if (route.request().method() === "GET") return route.continue()
    console.warn("  !! BLOCKED a POST to the generate route")
    return route.abort()
  })
  const block = page.getByRole("region", { name: "Study this course" })
  const make = block.getByRole("button", { name: "Make overview" })
  await make.waitFor()
  if (SHOTS === "cost") await costShots(page, block, make)
  else await switchShots(page, block, make)
} finally {
  for (const f of readdirSync(OUT).filter((f) => f.startsWith(".raw-"))) rmSync(join(OUT, f), { force: true })
  await browser.close()
}
