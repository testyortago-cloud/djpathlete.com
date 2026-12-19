// Captures the gap list of Study and "Draft a post" (P7) on the REAL dev app: the note on the Ask page, the list,
// Dismiss and Undo, the dismissed list, the outline being written, the blog writer, "Post started", and a phone.
//
//   npm run dev                              # port 3050, from the study worktree
//   node scripts/capture-study-gaps.mjs      # writes ONE real outline, for real money (outlineCost in lib/study/estimate.ts)
//
// LIGHT ONLY (admin). DEV CLONE ONLY. It moves two gaps of "Trailhead Strength & Conditioning" with the page's own
// buttons and puts them back as they were. Nothing is generated, saved or published in the blog writer: those requests
// are stopped here, and so is every request to Google. The pictures without notes are kept in RAW (a temporary folder unless it is set).

import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { chromium } from "playwright"
import { annotate } from "./_annotate-lib.mjs"

const DEV_REF = "anjvztjiokcgiyhobknq"
const APP = process.env.APP ?? "http://localhost:3050"
const OUT = "screenshots/study-p7"
const RAW = process.env.RAW ?? mkdtempSync(join(tmpdir(), "study-gaps-"))
const DSF = 2
const BUSINESS = "82d5b238-1653-4a04-9d2d-2f65e5a8c225" // Trailhead Strength & Conditioning
/** Two open gaps of that business. */
const TO_DISMISS = "What pressure should my car tyres be?"
const TO_DRAFT = "When can someone sprint again after a hamstring strain?"

if (!readFileSync(".env.local", "utf8").match(new RegExp(`^NEXT_PUBLIC_SUPABASE_URL=.*//${DEV_REF}\\.`, "m"))) {
  throw new Error("DEV CLONE ONLY")
}

async function launchChromium() {
  try {
    return await chromium.launch()
  } catch (err) {
    const cache = join(process.env.HOME ?? "", "Library/Caches/ms-playwright")
    const shells = existsSync(cache) ? readdirSync(cache).filter((d) => d.startsWith("chromium_headless_shell-")) : []
    for (const s of shells.sort().reverse()) {
      const exe = join(cache, s, "chrome-headless-shell-mac-arm64", "chrome-headless-shell")
      if (existsSync(exe)) return chromium.launch({ executablePath: exe })
    }
    throw err
  }
}

// Above the element's middle, or just outside its left or right edge, so the marker never covers the label it points at.
async function markerOn(locator, caption, side = "above") {
  const n = await locator.count()
  const box = n === 1 ? await locator.boundingBox() : null
  if (!box) throw new Error(`marker matched ${n}, or has no box: "${caption}"`)
  const [x, y] = {
    above: [box.x + box.width / 2, box.y - 16],
    before: [box.x - 20, box.y + box.height / 2],
    after: [box.x + box.width + 24, box.y + box.height / 2],
  }[side]
  return { x: Math.round(x * DSF), y: Math.round(y * DSF), caption }
}

/** Takes the page as it stands and burns the notes in. */
async function shoot(page, file, { markers, ...notes }) {
  const at = await Promise.all(markers.map((m) => markerOn(...m)))
  await page.screenshot({ path: join(RAW, file) })
  await annotate(join(RAW, file), `${OUT}/${file}`, { ...notes, markers: at })
  console.log(`  ${file} done`)
}

mkdirSync(OUT, { recursive: true })
console.log(`raw pictures in ${RAW}`)
const browser = await launchChromium()
const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: DSF })

try {
  await ctx.route(/google|doubleclick/, (route) => route.abort())
  const p0 = await ctx.newPage()
  await p0.goto(`${APP}/api/dev/login?callbackUrl=/admin/dashboard`, { waitUntil: "domcontentloaded" })
  await p0.waitForTimeout(2500)
  if (!p0.url().includes("/admin")) throw new Error(`dev-login did not reach /admin (at ${p0.url()})`)
  await p0.close()
  await ctx.addCookies([{ name: "djp_business", value: BUSINESS, url: APP }])
  const page = await ctx.newPage()
  await page.route("**/api/**", (route) => {
    const read = ["GET", "HEAD", "OPTIONS"].includes(route.request().method())
    return read || route.request().url().includes("/api/admin/study/gaps/") ? route.fallback() : route.abort()
  })
  let outlines = 0
  page.on("request", (r) => void (r.url().endsWith("/outline") && outlines++))

  const tidy = () => page.addStyleTag({ content: `nextjs-portal, [data-nextjs-toast] { display: none !important; }` })
  const open = async (path) => {
    await page.goto(`${APP}${path}`, { waitUntil: "networkidle" })
    await tidy()
  }
  const main = page.locator("main")
  const row = (question) => main.locator("tr").filter({ hasText: question })
  const button = (question, name) => row(question).getByRole("button", { name })
  const which = page.getByLabel("Which questions to show")
  const tab = main.getByRole("link", { name: /^Gaps/ })
  const said = (text) => page.locator("[data-sonner-toast]").filter({ hasText: text })
  const settled = () => page.waitForTimeout(700)

  // The Ask page: a question that was asked before. Reading it again costs nothing.
  await open("/admin/study/ask")
  const asked = page.getByRole("button", { name: TO_DRAFT }).first()
  await asked.click()
  const answer = page.locator(`[id="${await asked.getAttribute("aria-controls")}"]`)
  await answer.evaluate((el) => window.scrollTo(0, el.getBoundingClientRect().top + scrollY - 450))
  await settled()
  await shoot(page, "01-ask-page.png", {
    title: "A question your courses do not answer",
    subtitle: "It says so, makes nothing up, and puts the question on your gap list.",
    markers: [
      [answer.getByText(/Nothing was guessed/), "No answer is better than a guess.", "before"],
      [answer.getByRole("link", { name: "gap list" }), "Opens the list of these questions.", "after"],
    ],
  })

  await open("/admin/study/gaps")
  await shoot(page, "02-gap-list.png", {
    title: "The gap list: what to study next",
    subtitle: "Every question your courses do not answer, the ones you ask most at the top.",
    markers: [
      [tab, "How many are left to study.", "after"],
      [main.getByRole("columnheader", { name: "Times asked" }), "How many times you asked it.", "before"],
      [button(TO_DISMISS, /^Draft a post/), "Starts a blog post about it."],
      [button(TO_DISMISS, /^Dismiss/), "Takes it off the list."],
      [main.getByText(/^Each outline costs/), "What a press on Draft a post costs.", "after"],
    ],
  })

  await button(TO_DISMISS, /^Dismiss/).click()
  await said("Dismissed").waitFor()
  await row(TO_DISMISS).waitFor({ state: "detached" })
  await page.mouse.move(0, 0)
  await settled()
  await shoot(page, "03-dismissed.png", {
    title: "Not worth studying? Dismiss it",
    subtitle: "The question about car tyres is off the list.",
    markers: [
      [said("Dismissed").getByRole("button", { name: "Undo" }), "Pressed by mistake? This brings it back."],
      [tab, "One less to study.", "after"],
      [which, "Dismissed questions are kept. Choose Dismissed here to see them."],
    ],
  })

  await which.selectOption("dismissed")
  await said("Dismissed").waitFor({ state: "detached", timeout: 15_000 })
  await settled()
  await shoot(page, "04-dismissed-list.png", {
    title: "The questions you dismissed",
    subtitle: "Nothing is thrown away.",
    markers: [
      [which, "The list you are looking at."],
      [button(TO_DISMISS, /^Put back/), "Puts it back on your list to study.", "before"],
    ],
  })

  await which.selectOption("study")
  const draft = button(TO_DRAFT, /^Draft a post/)
  await draft.click()
  const writing = main.getByRole("button", { name: "Writing the outline" })
  await writing.waitFor()
  await page.mouse.move(0, 0)
  await page.waitForTimeout(300) // the buttons fade
  await shoot(page, "05-writing-the-outline.png", {
    title: "Draft a post",
    subtitle: "It writes a short outline: a title and a few points. This takes a few seconds.",
    markers: [[writing, "One press is enough. The other buttons wait until it is done."]],
  })

  await page.waitForURL("**/admin/blog/new**", { timeout: 60_000 })
  await tidy()
  const dialog = page.getByRole("dialog")
  const box = dialog.locator("textarea").first()
  await box.waitFor()
  await page.waitForTimeout(1500)
  console.log(`--- the outline, at ${page.url()}\n${await box.inputValue()}\n---`)
  await shoot(page, "06-blog-writer.png", {
    title: "The blog writer opens with the outline in it",
    subtitle: "The outline says what to explain. It gives no answer, because your courses do not have one.",
    markers: [
      [box, "Read it and change what you like.", "before"],
      [dialog.getByText("Primary keyword"), "Fill this in. Nothing is written until you press Generate.", "before"],
    ],
  })

  await open("/admin/study/gaps")
  await shoot(page, "07-post-started.png", {
    title: "Back on the gap list",
    subtitle: "You can see which questions you already started a post about.",
    markers: [
      [row(TO_DRAFT).getByText("Post started").locator("visible=true"), "The outline was made."],
      [tab, "It no longer counts as left to study.", "after"],
    ],
  })

  await page.setViewportSize({ width: 390, height: 1000 })
  await open("/admin/study/gaps")
  const wide = await main.evaluate((el) => el.scrollWidth - el.clientWidth)
  if (wide > 0) console.warn(`  !! the page scrolls sideways by ${wide}px`)
  for (const b of await page.locator("main a, main button, main select").all()) {
    const size = await b.boundingBox()
    if (size && size.height < 44) console.warn(`  !! ${size.height}px tall on a phone: ${await b.textContent()}`)
  }
  await shoot(page, "08-phone.png", {
    scale: 1.5,
    title: "On a phone",
    subtitle: "The same list, with the buttons under each question.",
    markers: [
      [which, "To study next, or the ones you dismissed."],
      [button(TO_DRAFT, /^Draft a post/), "Starts a blog post about it.", "before"],
      [button(TO_DRAFT, /^Dismiss/), "Takes it off the list.", "after"],
    ],
  })

  // As it was: both are to study.
  await page.setViewportSize({ width: 1440, height: 1000 })
  await open("/admin/study/gaps")
  await button(TO_DRAFT, /^Dismiss/).click()
  await row(TO_DRAFT).waitFor({ state: "detached" })
  await which.selectOption("dismissed")
  for (const question of [TO_DRAFT, TO_DISMISS]) {
    await button(question, /^Put back/).click()
    await row(question).waitFor({ state: "detached" })
  }
  console.log(`outlines written: ${outlines}. The tab says: ${await tab.textContent()}`)
} finally {
  await browser.close()
}
