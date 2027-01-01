// Captures adding videos to Study (P2.4) on the REAL dev app: the preview that refuses one over 4 hours or 5 GB.
//
//   npm run dev        # port 3050, from the study worktree
//   STUDY_CLIPS=<folder of made test clips> node scripts/capture-study-video.mjs
//
// The clips are plain grey, made with ffmpeg (-f lavfi -i color=gray:r=1:d=14460), plus an empty 5121 MB file.
// LIGHT ONLY (admin). DEV CLONE ONLY. Read-only: it fills the file picker, and never clicks Upload.

import { mkdirSync, existsSync, readdirSync, readFileSync, rmSync } from "node:fs"
import { join } from "node:path"
import { chromium } from "playwright"
import { annotate } from "./_annotate-lib.mjs"

const DEV_REF = "anjvztjiokcgiyhobknq"
const APP = process.env.APP ?? "http://localhost:3050"
const OUT = "screenshots/study-p2.4"
const WIDTH = 1440
const HEIGHT = 1000
const DSF = 2
const BUSINESS = process.env.STUDY_BUSINESS ?? "95ea4120-dc97-4faf-a0f3-20eb7f9959e5"
const CLIPS = process.env.STUDY_CLIPS // a folder of made test videos, see the header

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

  const page = await ctx.newPage()
  await page.goto(`${APP}/admin/study`, { waitUntil: "networkidle" })
  await page.getByRole("heading", { name: "Study", exact: true }).waitFor({ timeout: 30000 })
  await page.getByLabel("Files to add").setInputFiles(readdirSync(CLIPS).map((f) => join(CLIPS, f)))
  await page.getByText(/can't be added/).waitFor({ timeout: 40000 })
  await page
    .getByRole("button", { name: /^Upload/ })
    .first()
    .scrollIntoViewIfNeeded()
  await settle(page)
  await page.screenshot({ path: `${OUT}/.raw-01.png` })
  await annotate(`${OUT}/.raw-01.png`, `${OUT}/01-videos-refused.png`, {
    title: "Videos are checked before anything uploads",
    subtitle: "Three made test clips. The limit is 4 hours and 5 GB for a video.",
    markers: [
      await markerOn(page, page.getByText("1 file", { exact: true }), "The clip of exactly 4 hours is accepted."),
      await markerOn(
        page,
        page.getByText(/This video is over 4 hours/),
        "One minute more is refused, with what to do.",
        { place: "after" },
      ),
      await markerOn(page, page.getByText(/This video is over 5 GB/), "So is one over 5 GB.", { place: "after" }),
    ],
  })
  rmSync(`${OUT}/.raw-01.png`)
  console.log("  01 done (Upload NOT clicked)")
} finally {
  await browser.close()
}
