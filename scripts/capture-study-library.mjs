// Captures the Study library (P1) on the REAL dev app with Darren's real
// "AI INJURIES" files, dropped by the owner on 2026-12-16.
//
//   npm run dev        # port 3050, from the study worktree
//   node scripts/capture-study-library.mjs
//
// LIGHT ONLY (admin). DEV CLONE ONLY. Read-only: it opens pages and fills the
// uploader's folder picker to show the preview, but never clicks Upload.

import { mkdirSync, existsSync, readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { chromium } from "playwright"
import { annotate } from "./_annotate-lib.mjs"

const DEV_REF = "anjvztjiokcgiyhobknq"
const APP = process.env.APP ?? "http://localhost:3050"
const OUT = "screenshots/study-p1"
const WIDTH = 1440
const HEIGHT = 1000
const DSF = 2
const BUSINESS = process.env.STUDY_BUSINESS ?? "95ea4120-dc97-4faf-a0f3-20eb7f9959e5"
const FOLDER = process.env.STUDY_FOLDER ?? join(process.env.HOME, "Downloads/AI INJURIES unzipped/AI INJURIES")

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
      ? readdirSync(cache).filter((d) => d.startsWith("chromium_headless_shell-")).sort().reverse()
      : []
    for (const s of shells) {
      const exe = join(cache, s, "chrome-headless-shell-mac-arm64", "chrome-headless-shell")
      if (existsSync(exe)) return chromium.launch({ executablePath: exe })
    }
    throw err
  }
}

async function markerOn(page, locator, caption, { dx = 0, dy = 0, place = "left" } = {}) {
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
  const cx = place === "center" ? box.x + box.width / 2 : place === "after" ? box.x + box.width + 22 : box.x - 22
  return { x: Math.round((cx + dx) * DSF), y: Math.round((box.y + box.height / 2 + dy) * DSF), caption }
}

async function settle(page) {
  await page.addStyleTag({ content: `nextjs-portal, [data-nextjs-toast] { display: none !important; }` })
  await page.mouse.move(4, 4)
  await page.waitForTimeout(400)
}

const browser = await launchChromium()
const ctx = await browser.newContext({ viewport: { width: WIDTH, height: HEIGHT }, deviceScaleFactor: DSF })
mkdirSync(OUT, { recursive: true })

try {
  const p0 = await ctx.newPage()
  await p0.goto(`${APP}/api/dev/login?callbackUrl=/admin/dashboard`, { waitUntil: "domcontentloaded" })
  await p0.waitForTimeout(2500)
  if (!p0.url().includes("/admin")) throw new Error(`dev-login did not reach /admin (at ${p0.url()})`)
  await p0.close()
  await ctx.addCookies([{ name: "djp_business", value: BUSINESS, url: APP }])

  // 1 — library list
  const page = await ctx.newPage()
  await page.goto(`${APP}/admin/study`, { waitUntil: "networkidle" })
  await page.getByRole("heading", { name: "Study", exact: true }).waitFor({ timeout: 30000 })
  await settle(page)
  const courseLink = page.getByRole("link", { name: /AI INJURIES/ })
  await page.screenshot({ path: `${OUT}/.raw-01.png` })
  await annotate(`${OUT}/.raw-01.png`, `${OUT}/01-library.png`, {
    title: "Study: every course in one place",
    subtitle: "Darren's real AI INJURIES folder, dropped in on the dev site. Nothing is read yet; that comes next.",
    markers: [
      await markerOn(page, courseLink, "The course, made from the folder. Click it to arrange it."),
      await markerOn(page, page.getByText("General").first(), "No body area tagged yet, so it counts as general.", { place: "after" }),
      await markerOn(page, page.getByText("Waiting to be read").first(), "Files are stored. Reading them is the next step.", { place: "after" }),
      await markerOn(page, page.getByText("Add a course").first(), "Drop another folder or files here."),
    ],
  })
  console.log("  01 done")

  // 2 — course page
  await courseLink.first().click()
  await page.waitForURL(/\/admin\/study\/courses\//, { timeout: 30000 })
  await page.waitForLoadState("networkidle")
  await page.getByText("All courses").first().waitFor({ timeout: 30000 })
  await settle(page)
  await page.screenshot({ path: `${OUT}/.raw-02.png` })
  await annotate(`${OUT}/.raw-02.png`, `${OUT}/02-course-page.png`, {
    title: "A course: modules, lessons and files",
    subtitle: "Folder = course, sub-folder = module, files sit in their module. Drag to reorder, click a name to rename.",
    markers: [
      await markerOn(page, page.getByRole("button", { name: "Knee", exact: true }), "Tap a body area to tag the course. It saves at once."),
      await markerOn(page, page.getByText("All courses").first(), "Back to the list."),
      await markerOn(page, page.getByRole("button", { name: /Delete course/ }), "Delete asks first and says what goes."),
    ],
  })
  console.log("  02 done")

  // 3 — full course page (whole structure)
  await page.screenshot({ path: `${OUT}/.raw-03.png`, fullPage: true })
  await annotate(`${OUT}/.raw-03.png`, `${OUT}/03-course-page-full.png`, {
    title: "The whole course, top to bottom",
    subtitle: "All 24 files landed: 7 PDFs, 11 screenshots, 6 Loom links, each straight in its module. Each has Move to… and delete.",
    markers: [
      await markerOn(page, page.getByText("AI INJURIES / SHOULDER").first(), "The SHOULDER sub-folder became a module."),
      await markerOn(page, page.getByText("Making-Sense-of-Serratus-Anterior.pdf").first(), "A Cressey PDF, 2.9 MB, waiting to be read."),
      await markerOn(page, page.getByText(/Myth of Balancing Pushes and Pulls/).last(), "A Loom shortcut from the folder, kept as a link."),
      await markerOn(page, page.getByText("Add files").first(), "Add more files straight into this course."),
    ],
  })
  console.log("  03 done")

  // 4 — uploader preview with the real folder (never clicks Upload)
  await page.goto(`${APP}/admin/study`, { waitUntil: "networkidle" })
  await page.getByRole("heading", { name: "Study", exact: true }).waitFor({ timeout: 30000 })
  const folderInput = page.locator("input[type=file][webkitdirectory]").first()
  if ((await folderInput.count()) === 0) throw new Error("folder input not found")
  await folderInput.setInputFiles(FOLDER)
  await page.getByText(/allowed to keep a copy/i).first().waitFor({ timeout: 15000 })
  const uploadBtn = page.getByRole("button", { name: /^Upload/ })
  await uploadBtn.first().scrollIntoViewIfNeeded()
  await settle(page)
  await page.screenshot({ path: `${OUT}/.raw-04.png` })
  await annotate(`${OUT}/.raw-04.png`, `${OUT}/04-uploader-preview.png`, {
    title: "Before anything uploads: a preview",
    subtitle: "Darren sees what goes where, and what can't be added and why. Upload stays off until the tick.",
    markers: [
      await markerOn(page, page.getByText(/allowed to keep a copy/i).first(), "Required tick: he confirms he may keep a copy.", { dx: -46 }),
      await markerOn(page, uploadBtn, "Greyed out until the box is ticked."),
    ],
  })
  console.log("  04 done (Upload NOT clicked)")
} finally {
  await browser.close()
}
