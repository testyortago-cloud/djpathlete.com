// Captures the Loom rows (P2.5) on the REAL dev app: "Paste the transcript" and its dialog.
//
//   npm run dev        # port 3050, from the study worktree
//   node scripts/capture-study-loom.mjs
//
// LIGHT ONLY (admin). DEV CLONE ONLY. Read-only: opens the dialog and closes it with Escape; never types or saves.
// A read Loom (the timed transcript viewer) cannot be shown until Darren pastes a real transcript.

import { mkdirSync, existsSync, readdirSync, readFileSync, rmSync } from "node:fs"
import { join } from "node:path"
import { chromium } from "playwright"
import { annotate } from "./_annotate-lib.mjs"

const DEV_REF = "anjvztjiokcgiyhobknq"
const APP = process.env.APP ?? "http://localhost:3050"
const OUT = "screenshots/study-p2.5"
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

// Above the element's middle, so the marker never covers the label it points at.
async function markerOn(locator, caption, { dy = 0 } = {}) {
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
  return { x: Math.round((box.x + box.width / 2) * DSF), y: Math.round((box.y - 16 + dy) * DSF), caption }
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

  const paste = page.getByRole("button", { name: /^Paste the transcript:/ })
  console.log(`  Loom rows waiting for a transcript: ${await paste.count()}`)
  await paste.first().evaluate((el) => el.scrollIntoView({ block: "center" }))
  await page.mouse.move(4, 4)
  await page.waitForTimeout(400)
  await page.screenshot({ path: `${OUT}/.raw-01.png` })
  await annotate(`${OUT}/.raw-01.png`, `${OUT}/01-loom-rows.png`, {
    title: "Each Loom link can now take its transcript",
    subtitle: "A Loom that has no transcript yet waits. \"Read files\" skips it.",
    markers: [
      await markerOn(paste.first(), "Click to paste the transcript from Loom."),
      await markerOn(page.getByRole("link", { name: /Open in Loom/ }).first(), "Opens the video in Loom, to copy its transcript."),
    ],
  })
  console.log("  01 done")

  await paste.first().click()
  const dialog = page.getByRole("dialog")
  await dialog.waitFor()
  await page.waitForTimeout(400)
  await page.screenshot({ path: `${OUT}/.raw-02.png` })
  await annotate(`${OUT}/.raw-02.png`, `${OUT}/02-paste-dialog.png`, {
    title: "Paste the transcript",
    subtitle: "Copy it from Loom's Transcript panel, with the times. Save and read starts reading it.",
    markers: [
      await markerOn(dialog.getByRole("textbox", { name: "Transcript" }), "The pasted text goes here. A long one scrolls inside the box.", { dy: 70 }),
      await markerOn(dialog.getByRole("button", { name: "Save and read" }), "Saves the text and reads it. The row then shows Reading…"),
    ],
  })
  // The height cap, read off the real page (nothing is typed).
  console.log("  text box:", await dialog.getByRole("textbox", { name: "Transcript" }).evaluate((el) => {
    const c = getComputedStyle(el)
    return { height: c.height, maxHeight: c.maxHeight, overflowY: c.overflowY, fieldSizing: c.fieldSizing }
  }))
  await page.keyboard.press("Escape")
  await dialog.waitFor({ state: "detached" })
  console.log("  02 done (closed with Escape, nothing saved)")
} finally {
  for (const f of [".raw-01.png", ".raw-02.png"]) rmSync(join(OUT, f), { force: true })
  await browser.close()
}
