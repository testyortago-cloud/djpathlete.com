// Captures a topic's page in Study (P5.3) on the REAL dev app: the courses side by side, where they agree, when to refer
// on, the check, a phone, the Topics list and "Topics in this course".
//
//   npm run dev        # port 3050, from the study worktree
//   node scripts/capture-study-topic-page.mjs
//
// LIGHT ONLY (admin). DEV CLONE ONLY. Writes one thing: it marks one page as checked, and undoes it again.

import { mkdirSync, existsSync, readdirSync, readFileSync, rmSync } from "node:fs"
import { join } from "node:path"
import { chromium } from "playwright"
import { annotate } from "./_annotate-lib.mjs"

const DEV_REF = "anjvztjiokcgiyhobknq"
const APP = process.env.APP ?? "http://localhost:3050"
const OUT = "screenshots/study-p5.3"
const DSF = 2
const BUSINESS = "82d5b238-1653-4a04-9d2d-2f65e5a8c225" // Trailhead Strength & Conditioning
const TOPICS = {
  sideBySide: "243326b5-9ce7-47b8-b43b-4ea4a707478c", // Scapular rotation
  agree: "4958dc79-3d16-4f48-98ba-a2fc5b7aaeb6", // Levator scapulae
  refer: "3299c34f-26e4-4543-8cf9-4d3ed5ac2ad3", // Thoracic outlet syndrome
}
const COURSE = "4bd5c17a-c62d-4ead-89b5-10fe60aef825" // Nuances of the Neck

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

// Above the element's middle, or just outside its left or right edge, so the marker never covers the label it points at.
async function markerOn(locator, caption, { before = false, after = false } = {}) {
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
  if (after)
    return { x: Math.round((box.x + box.width + 24) * DSF), y: Math.round((box.y + box.height / 2) * DSF), caption }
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
  const before = { before: true }
  const open = async (path) => {
    await page.goto(`${APP}/admin/study/${path}`, { waitUntil: "networkidle" })
    await page.addStyleTag({ content: `nextjs-portal, [data-nextjs-toast] { display: none !important; }` })
  }
  const section = (name) => page.locator("section").filter({ has: page.getByRole("heading", { name, exact: true }) })
  const toTop = (locator, gap = 90) =>
    locator.evaluate((el, gap) => window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - gap), gap)
  const heading = (name) => page.getByRole("heading", { name, exact: true })

  await open(`topics/${TOPICS.sideBySide}`)
  const says = section("What your courses say")
  await shoot(page, "01-side-by-side.png", {
    title: "What each course says, side by side",
    subtitle: "One column for each course, with the picture and the source of every point.",
    markers: [
      [page.getByRole("link", { name: "All topics" }), "Back to the list of topics.", before],
      [page.getByText("Your files have changed since this was made."), "A course was added after this page was made."],
      [says.getByRole("heading", { level: 3 }).nth(0), "The course these points are from.", before],
      [says.getByRole("button", { name: /^Enlarge/ }).nth(2), "Press a picture to see it large.", before],
      [says.getByRole("link").nth(2), "Opens the file at that page.", before],
    ],
  })

  await open(`topics/${TOPICS.agree}`)
  const agree = section("Where they agree")
  await toTop(agree)
  await shoot(page, "02-agree.png", {
    title: "Where they agree",
    subtitle: "Points that at least two of your courses say.",
    markers: [
      [heading("Where they agree"), "Only what both courses say by themselves.", before],
      [agree.getByRole("list", { name: "Courses" }).first(), "The courses that say it.", before],
      [heading("Where they differ"), "When nothing was found, it says so.", before],
    ],
  })

  await open(`topics/${TOPICS.refer}`)
  const refer = section("When to refer on")
  await toTop(refer, 420)
  await shoot(page, "03-refer-on.png", {
    title: "When to refer on",
    subtitle: "The safety section. It is the only red one on the page.",
    markers: [
      [refer.getByRole("heading"), "Easy to find when you scroll.", before],
      [refer.getByRole("link").first(), "Where the course says it.", before],
      [page.getByText(/left out because/), "How many lines were left out, and why.", before],
    ],
  })

  await open(`topics/${TOPICS.agree}`)
  await page.getByRole("button", { name: "Mark as checked" }).click()
  const undo = page.getByRole("button", { name: "Undo" })
  await undo.waitFor({ timeout: 30000 })
  try {
    await shoot(page, "04-checked.png", {
      title: "Checked by you",
      subtitle: "After reading the page, you mark it. If the page is made again, the mark goes away.",
      markers: [
        [page.getByText(/^Checked by you on/), "Who checked it, and when.", before],
        [undo, "Takes the mark off again.", { after: true }],
        [page.getByRole("button", { name: "Make again" }), "Makes the page again. It shows the cost first."],
      ],
    })
  } finally {
    await undo.click()
    await page.getByText("Not checked yet").waitFor({ timeout: 30000 })
  }

  await open("topics")
  await shoot(page, "06-topics-list.png", {
    title: "The list says how each page stands",
    subtitle: "Press a topic to open its page.",
    markers: [
      [page.getByRole("link", { name: "Biceps tenodesis" }), "Opens the page.", before],
      [page.getByText("Page ready", { exact: true }).nth(1), "There is a page to read."],
      [page.getByText("Out of date").first(), "Your files have changed since it was made."],
    ],
  })

  await open(`courses/${COURSE}`)
  const topics = section("Topics in this course")
  await shoot(page, "07-topics-in-a-course.png", {
    title: "Topics in this course",
    subtitle: "On the course's own page: the topics that use it.",
    markers: [
      [topics.getByRole("heading"), "Only topics you kept.", before],
      [topics.getByRole("link").first(), "Opens the topic's page.", before],
    ],
  })

  await page.setViewportSize({ width: 390, height: 1100 })
  await open(`topics/${TOPICS.agree}`)
  const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
  if (wide > 0) console.warn(`  !! the page scrolls sideways by ${wide}px`)
  for (const b of await page.locator("main a, main button").all()) {
    const box = await b.boundingBox()
    if (box && box.height < 44) console.warn(`  !! ${box.height}px tall on a phone: ${await b.textContent()}`)
  }
  await shoot(page, "05-phone.png", {
    scale: 1.5,
    title: "On a phone",
    subtitle: "The courses come one under the other.",
    markers: [
      [page.getByRole("button", { name: "Mark as checked" }), "Large buttons."],
      [says.getByRole("heading", { level: 3 }).first(), "The first course. The next one is below it.", before],
    ],
  })
} finally {
  for (const f of readdirSync(OUT).filter((f) => f.startsWith(".raw-"))) rmSync(join(OUT, f), { force: true })
  await browser.close()
}
