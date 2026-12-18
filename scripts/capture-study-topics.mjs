// Captures the Topics page of Study (P5.1) on the REAL dev app: the list, "Add a topic", and a phone.
//
//   npm run dev        # port 3050, from the study worktree
//   node scripts/capture-study-topics.mjs
//
// Needs suggestions, and at least one kept topic, in the list.
// LIGHT ONLY (admin). DEV CLONE ONLY. Read-only: every write from the page is stopped before it leaves the browser.

import { mkdirSync, existsSync, readdirSync, readFileSync, rmSync } from "node:fs"
import { join } from "node:path"
import { chromium } from "playwright"
import { annotate } from "./_annotate-lib.mjs"

const DEV_REF = "anjvztjiokcgiyhobknq"
const APP = process.env.APP ?? "http://localhost:3050"
const OUT = "screenshots/study-p5.1"
const DSF = 2
const BUSINESS = process.env.STUDY_BUSINESS ?? "95ea4120-dc97-4faf-a0f3-20eb7f9959e5"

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

/** Takes the page as it stands and burns the notes in. */
async function shoot(page, file, opts) {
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
  await page.route("**/api/admin/study/topics**", (route) => {
    if (route.request().method() === "GET") return route.continue()
    console.warn("  !! BLOCKED a write to the topics routes")
    return route.abort()
  })
  await page.goto(`${APP}/admin/study/topics`, { waitUntil: "networkidle" })
  await page.addStyleTag({ content: `nextjs-portal, [data-nextjs-toast] { display: none !important; }` })

  const before = { before: true }
  const kept = page.getByRole("row").filter({ has: page.getByText("Kept", { exact: true }) })
  const suggested = page.getByRole("row").filter({ has: page.getByText("Suggested", { exact: true }) })
  await kept.first().waitFor({ timeout: 30000 })
  // The body area of the first kept topic, from its heading down, with a kept topic and suggestions together.
  const area = page
    .locator("tbody")
    .filter({ has: page.getByText("Kept", { exact: true }) })
    .first()
  const toArea = (gap) =>
    area.evaluate((el, gap) => window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - gap), gap)

  await shoot(page, "01-topics.png", {
    title: "The topics your courses cover",
    subtitle: "Found in the courses, and grouped by body area.",
    markers: [
      [page.getByRole("navigation", { name: "Study" }), "The open page is dark. Courses is one press away.", before],
      [page.getByLabel("Show one body area"), "Show one body area only.", before],
      [page.getByRole("button", { name: "Suggest topics" }), "Finds topics in the courses. It shows the cost first."],
      [suggested.first().getByRole("button", { name: /^Keep/ }), "Keep a suggestion, or remove it.", before],
    ],
  })

  await toArea(90)
  await shoot(page, "02-kept-and-suggested.png", {
    title: "Kept topics come first",
    subtitle: "Suggestions wait below them, until you keep or remove each one.",
    markers: [
      [kept.first().getByText("Kept", { exact: true }), "A topic that was kept: bold, with a green label."],
      [area.getByText("Suggested", { exact: true }).nth(1), "Still a suggestion."],
      [kept.first().getByRole("button", { name: /^Remove/ }), "Asks first, because you chose to keep it.", before],
    ],
  })

  await page.evaluate(() => window.scrollTo(0, 0))
  await page.getByRole("button", { name: "Add a topic" }).click()
  const dialog = page.getByRole("dialog")
  await dialog.getByLabel("Topic", { exact: true }).fill("Jumper's knee")
  await dialog.getByLabel(/^Body area/).selectOption("knee")
  await shoot(page, "03-add-a-topic.png", {
    title: "Add your own topic",
    subtitle: "For a subject that was not suggested.",
    markers: [
      [dialog.getByLabel("Topic", { exact: true }), "What you want to look up.", before],
      [dialog.getByLabel(/^Body area/), "Where it goes in the list. You can leave it at General.", before],
      [dialog.getByRole("button", { name: "Add topic" }), "Puts it in the list as a kept topic."],
    ],
  })
  await dialog.getByRole("button", { name: "Cancel" }).click()
  await dialog.waitFor({ state: "detached" })

  await page.setViewportSize({ width: 390, height: 844 })
  await page.waitForTimeout(600) // the buttons grow to their phone size
  await toArea(90)
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
  if (wide > 0) console.warn(`  !! the page scrolls sideways by ${wide}px`)
  for (const b of await page.getByRole("button", { name: /^(Keep|Remove|Add a topic|Suggest topics)/ }).all()) {
    const box = await b.boundingBox()
    if (box && box.height < 44) console.warn(`  !! a button is ${box.height}px tall on a phone`)
  }
  await shoot(page, "04-phone.png", {
    scale: 1.5,
    title: "On a phone",
    subtitle: "The same list. The course is under each topic.",
    markers: [
      [kept.first().getByText("Kept", { exact: true }), "A kept topic.", before],
      [area.getByRole("button", { name: /^Keep/ }).first(), "Large buttons.", before],
    ],
  })
} finally {
  for (const f of readdirSync(OUT).filter((f) => f.startsWith(".raw-"))) rmSync(join(OUT, f), { force: true })
  await browser.close()
}
