// Captures two screens changed by the fixes after the whole-branch review, on the REAL dev app:
//   1. The Gaps page's two lists as a switch (open tab, hover, the other list).
//   2. A file whose upload died: "Upload stopped" on the course page, and the course in the library.
//
//   npm run dev                                         # port 3050, from the study worktree
//   node scripts/capture-study-final-fixes.mjs stuck    # makes ONE stuck upload in "Nuances of the Neck"; prints its id
//   (age that row by 7 hours on the dev clone)          # nothing in the product can age a row
//   node scripts/capture-study-final-fixes.mjs shots    # the pictures; then deletes the stuck file with its own button
//
// LIGHT ONLY (admin). DEV CLONE ONLY. No AI is used. Every request to Google is stopped. In "stuck" the bytes and the
// clean-up are stopped here, which is exactly what a closed tab does to a real upload.

import { mkdirSync, mkdtempSync, readFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { chromium } from "playwright"
import { annotate } from "./_annotate-lib.mjs"

const DEV_REF = "anjvztjiokcgiyhobknq"
const APP = process.env.APP ?? "http://localhost:3050"
const OUT = "screenshots/study-final-fixes"
const RAW = process.env.RAW ?? mkdtempSync(join(tmpdir(), "study-final-"))
const DSF = 2
const BUSINESS = "82d5b238-1653-4a04-9d2d-2f65e5a8c225" // Trailhead Strength & Conditioning
const COURSE = "4bd5c17a-c62d-4ead-89b5-10fe60aef825" // Nuances of the Neck
const STUCK_NAME = "Neck mobility handout.txt"

if (!readFileSync(".env.local", "utf8").match(new RegExp(`^NEXT_PUBLIC_SUPABASE_URL=.*//${DEV_REF}\\.`, "m"))) {
  throw new Error("DEV CLONE ONLY")
}
const mode = process.argv[2]
if (!["stuck", "shots"].includes(mode)) throw new Error("usage: capture-study-final-fixes.mjs stuck|shots")

async function markerOn(locator, caption, side = "above") {
  const n = await locator.count()
  const box = n === 1 ? await locator.boundingBox() : null
  if (!box) throw new Error(`marker matched ${n}, or has no box: "${caption}"`)
  const [x, y] = {
    above: [box.x + box.width / 2, box.y - 16],
    below: [box.x + box.width / 2, box.y + box.height + 16],
    before: [box.x - 20, box.y + box.height / 2],
    after: [box.x + box.width + 24, box.y + box.height / 2],
  }[side]
  return { x: Math.round(x * DSF), y: Math.round(y * DSF), caption }
}
async function shoot(page, file, { markers, ...notes }) {
  const at = await Promise.all(markers.map((m) => markerOn(...m)))
  await page.screenshot({ path: join(RAW, file) })
  await annotate(join(RAW, file), `${OUT}/${file}`, { ...notes, markers: at })
  console.log(`  ${file} done`)
}

mkdirSync(OUT, { recursive: true })
const browser = await chromium.launch()
const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: DSF })
try {
  await ctx.route(/google|doubleclick/, (route) => (route.request().url().includes("storage.googleapis.com") ? route.fallback() : route.abort()))
  const p0 = await ctx.newPage()
  await p0.goto(`${APP}/api/dev/login?callbackUrl=/admin/dashboard`, { waitUntil: "domcontentloaded" })
  await p0.waitForTimeout(2500)
  if (!p0.url().includes("/admin")) throw new Error(`dev-login did not reach /admin (at ${p0.url()})`)
  await p0.close()
  await ctx.addCookies([{ name: "djp_business", value: BUSINESS, url: APP }])
  const page = await ctx.newPage()
  const tidy = () => page.addStyleTag({ content: `nextjs-portal, [data-nextjs-toast] { display: none !important; }` })
  const open = async (path) => {
    await page.goto(`${APP}${path}`, { waitUntil: "networkidle", timeout: 120000 })
    await tidy()
  }
  const main = page.locator("main")

  if (mode === "stuck") {
    // A closed tab: the bytes never arrive and nothing cleans up.
    await page.route(/storage\.googleapis\.com|firebasestorage/, (route) => route.abort())
    await page.route(/\/api\/admin\/study\/files\/[^/]+$/, (route) =>
      route.request().method() === "DELETE" ? route.abort() : route.fallback(),
    )
    let made = null
    page.on("response", async (r) => {
      if (r.url().endsWith("/files/upload-url") && r.ok()) made = (await r.json()).file?.id ?? made
    })
    await open(`/admin/study/courses/${COURSE}`)
    await page.getByLabel("Files to add").setInputFiles({
      name: STUCK_NAME,
      mimeType: "text/plain",
      buffer: Buffer.from("Chin tucks: 3 sets of 10, hold 5 seconds.\n"),
    })
    const allowed = page.locator("#study-allowed")
    if ((await allowed.getAttribute("data-state")) !== "checked") await allowed.click()
    await page.getByRole("button", { name: /^Upload$/ }).click()
    await page.waitForTimeout(8000)
    if (!made) throw new Error("no file row was made")
    console.log(`STUCK_FILE_ID=${made}`)
  } else {
    // 1. Gaps: the switch, its hover, and the other list.
    await open("/admin/study/gaps")
    const lists = main.getByRole("group", { name: "Which questions to show" })
    const studyTab = lists.getByRole("button", { name: /^To study next/ })
    const dismissedTab = lists.getByRole("button", { name: /^Dismissed/ })
    await dismissedTab.hover()
    await page.waitForTimeout(400)
    await shoot(page, "01-gaps-switch.png", {
      title: "Two lists, side by side",
      subtitle: "The open list is dark. Each one says how many questions are in it.",
      markers: [
        [studyTab, "Open now: the questions left to study.", "below"],
        [dismissedTab, "The pointer is on it: it turns grey before you press.", "below"],
      ],
    })
    await dismissedTab.click()
    await page.mouse.move(0, 0)
    await page.waitForTimeout(600)
    await shoot(page, "02-gaps-dismissed.png", {
      title: "The questions you took off the list",
      subtitle: "Press To study next to go back.",
      markers: [[dismissedTab, "Open now.", "below"]],
    })

    // 2. A dead upload.
    await open(`/admin/study/courses/${COURSE}`)
    const row = main.locator("li, tr").filter({ hasText: STUCK_NAME }).last()
    await row.scrollIntoViewIfNeeded()
    await page.evaluate(() => window.scrollBy(0, -200))
    await page.waitForTimeout(500)
    await shoot(page, "03-upload-stopped.png", {
      title: "An upload that stopped",
      subtitle: "The tab was closed while the file was going up. The page now says so, and what to do.",
      markers: [
        [row.getByText("Upload stopped", { exact: true }), "It no longer says Uploading for ever.", "above"],
        [row.getByText(/Delete it and add the file again/), "What to do about it.", "below"],
      ],
    })
    await open("/admin/study")
    const courseRow = main.locator("tr").filter({ hasText: "Nuances of the Neck" })
    await shoot(page, "04-library-needs-a-look.png", {
      title: "The library flags the course too",
      subtitle: "It no longer says Waiting to be read.",
      markers: [[courseRow.getByText("Needs a look", { exact: true }).filter({ visible: true }), "Open the course to see which file.", "above"]],
    })

    // Put it back: delete the stuck file with its own button.
    await open(`/admin/study/courses/${COURSE}`)
    const del = main.locator("li, tr").filter({ hasText: STUCK_NAME }).last().getByRole("button", { name: /Delete/ })
    await del.click()
    const confirm = page.getByRole("alertdialog").or(page.getByRole("dialog")).getByRole("button", { name: /^Delete/ })
    if (await confirm.count()) await confirm.first().click()
    await page.waitForTimeout(3000)
    await open(`/admin/study/courses/${COURSE}`)
    console.log(`stuck file still listed: ${await main.getByText(STUCK_NAME).count()}`)
  }
} finally {
  await browser.close()
}
