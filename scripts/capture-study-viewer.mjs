// Captures the Study source viewer (P2.2) on the REAL dev app, after Darren's
// "AI INJURIES" files were read on 2026-12-16 (18 files, 219 pages, $0.0215).
//
//   npm run dev        # port 3050, from the study worktree
//   node scripts/capture-study-viewer.mjs
//
// LIGHT ONLY (admin). DEV CLONE ONLY. Read-only: opens pages, never presses a button that writes.

import { mkdirSync, existsSync, readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { chromium } from "playwright"
import { annotate } from "./_annotate-lib.mjs"

const DEV_REF = "anjvztjiokcgiyhobknq"
const APP = process.env.APP ?? "http://localhost:3050"
const OUT = "screenshots/study-p2"
const WIDTH = 1440
const HEIGHT = 1000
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
  const cx = place === "after" ? box.x + box.width + 14 : box.x - 14
  return { x: Math.round((cx + dx) * DSF), y: Math.round((box.y + box.height / 2 + dy) * DSF), caption }
}

async function settle(page) {
  await page.addStyleTag({ content: `nextjs-portal, [data-nextjs-toast] { display: none !important; }` })
  await page.mouse.move(4, 4)
  // Only images on screen: a lazy image further down never loads, so waiting on it hangs.
  await page.evaluate(() =>
    Promise.race([
      Promise.all(
        [...document.images]
          .filter((i) => !i.complete && i.getBoundingClientRect().top < innerHeight && i.getBoundingClientRect().bottom > 0)
          .map((i) => new Promise((r) => { i.onload = i.onerror = r })),
      ),
      new Promise((r) => setTimeout(r, 15000)),
    ]),
  )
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
  const page = await ctx.newPage()

  // 1 — course page after reading
  await page.goto(`${APP}/admin/study/courses/${COURSE}`, { waitUntil: "networkidle" })
  await page.getByText("All courses").first().waitFor({ timeout: 30000 })
  const pdfLink = page.getByRole("link", { name: /Simplifying-Shoulder-Health/ })
  await pdfLink.first().evaluate((el) => el.scrollIntoView({ block: "center" }))
  await settle(page)
  await page.screenshot({ path: `${OUT}/.raw-01.png` })
  await annotate(`${OUT}/.raw-01.png`, `${OUT}/01-course-read.png`, {
    title: "After \"Read files\": every file is read",
    subtitle: "18 of 18 files read: 7 PDFs (208 pages) and 11 pictures. Loom links wait for their transcript.",
    markers: [
      await markerOn(page, pdfLink, "A read file is now a link. Click it to see what was read.", { dx: -24 }),
      await markerOn(page, page.getByText(/Myth of Balancing Pushes and Pulls/).last(), "Loom links are not read yet. Transcripts come next.", { dx: -24 }),
    ],
  })
  console.log("  01 done")

  // find a PDF page that was read from the picture (via the real pages route)
  const links = await page.locator(`a[href*="/admin/study/courses/${COURSE}/files/"]`).evaluateAll((as) => as.map((a) => a.getAttribute("href")))
  let visionHit = null
  let textHit = null
  for (const href of links) {
    const fileId = href.split("/files/")[1].split(/[?#]/)[0]
    const res = await page.request.get(`${APP}/api/admin/study/files/${fileId}/pages`)
    if (!res.ok()) continue
    const j = await res.json()
    if (!j.pages || j.pages.length < 2) continue
    const v = j.pages.find((p) => p.readBy === "vision")
    const t = j.pages.find((p) => p.readBy === "text" && p.text.length > 600)
    if (v && !visionHit) visionHit = { href, n: v.n, total: j.pages.length }
    if (t && !textHit) textHit = { href, n: t.n, total: j.pages.length }
    if (visionHit && textHit) break
  }
  if (!textHit) throw new Error("no text-read PDF page found")
  console.log("  text page:", textHit, "vision page:", visionHit)

  // 2 — a PDF page read as text
  // Top of the file, so the title, "Go to" and the first page are all on screen.
  await page.goto(`${APP}${textHit.href}`, { waitUntil: "networkidle" })
  const sec2 = page.getByRole("region", { name: `Page 1 of ${textHit.total}` })
  await sec2.waitFor({ timeout: 30000 })
  await settle(page)
  await page.screenshot({ path: `${OUT}/.raw-02.png` })
  await annotate(`${OUT}/.raw-02.png`, `${OUT}/02-pdf-page.png`, {
    title: "A PDF, page by page: the picture and its words",
    subtitle: "Each page shows as it looks, with the words read from it beside it. This is what answers will quote.",
    markers: [
      await markerOn(page, page.getByLabel("Go to page"), "Jump to any page.", { dx: -52 }),
      await markerOn(page, sec2.getByRole("heading"), "The page number, so a quote can point back here.", { dx: -20 }),
      await markerOn(page, page.getByText("Back to the course").first(), "Back to the course."),
    ],
  })
  console.log("  02 done")

  // 3 — a page read from the picture
  if (visionHit) {
    await page.goto(`${APP}${visionHit.href}?page=${visionHit.n}`, { waitUntil: "networkidle" })
    const sec3 = page.getByRole("region", { name: `Page ${visionHit.n} of ${visionHit.total}` })
    await sec3.waitFor({ timeout: 30000 })
    // ?page= scrolls the page to the very top, under the sticky app bar; centre it so its header shows.
    await sec3.evaluate((el) => el.scrollIntoView({ block: "center" }))
    await settle(page)
    await page.screenshot({ path: `${OUT}/.raw-03.png` })
    await annotate(`${OUT}/.raw-03.png`, `${OUT}/03-page-read-from-picture.png`, {
      title: "A page with few words: read from the picture",
      subtitle: "When a page is mostly a picture or a slide, the AI describes it. It is marked so Darren can tell.",
      markers: [
        await markerOn(page, sec3.getByText("Read from the picture"), "This page was read from the picture, not from its text."),
      ],
    })
    console.log("  03 done")
  } else console.warn("  !! no vision-read PDF page; 03 skipped")

  // 4 — a screenshot (image file) read
  await page.goto(`${APP}/admin/study/courses/${COURSE}`, { waitUntil: "networkidle" })
  await page.getByRole("link", { name: /Calves risk/ }).first().click()
  await page.waitForURL(/\/files\//, { timeout: 30000 })
  await page.getByRole("region", { name: /Page 1 of 1/ }).waitFor({ timeout: 30000 })
  await settle(page)
  await page.screenshot({ path: `${OUT}/.raw-04.png` })
  await annotate(`${OUT}/.raw-04.png`, `${OUT}/04-picture-read.png`, {
    title: "A screenshot from the folder, read",
    subtitle: "Screenshots he saved, like this post, are read into words, so they can be searched like the PDFs.",
    markers: [
      await markerOn(page, page.getByRole("heading", { level: 1 }), "The file's name, as it was in the folder."),
      await markerOn(page, page.getByText("Read from the picture").first(), "Read by the AI from the picture."),
    ],
  })
  console.log("  04 done")
} finally {
  await browser.close()
}
