// Captures the body areas, the search and the phone pages of Study (P8.1 to P8.3) on the REAL dev app.
//
//   npm run dev                                     # port 3050, from the study worktree
//   node scripts/capture-study-areas-search.mjs     # a few searches: a fraction of a cent
//
// LIGHT ONLY (admin). DEV CLONE ONLY. Nothing is changed: the search is the only request that is not a plain read, and
// every request to Google is stopped. The pictures without notes are kept in RAW (a temporary folder unless it is set).

import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { chromium } from "playwright"
import { annotate } from "./_annotate-lib.mjs"

const DEV_REF = "anjvztjiokcgiyhobknq"
const APP = process.env.APP ?? "http://localhost:3050"
const OUT = "screenshots/study-p8"
const RAW = process.env.RAW ?? mkdtempSync(join(tmpdir(), "study-areas-"))
const DSF = 2
const TRAILHEAD = "82d5b238-1653-4a04-9d2d-2f65e5a8c225" // topics, gaps and courses of five areas
const NORTHCREST = "95ea4120-dc97-4faf-a0f3-20eb7f9959e5" // has a course with an audio
const EMPTY = "24516411-4cd7-46c0-a4e9-7f34c29e9112" // no course at all
const WITH_AUDIO = "5fe59ad0-4e42-422e-baa7-dff9a0574ba8"

if (!readFileSync(".env.local", "utf8").match(new RegExp(`^NEXT_PUBLIC_SUPABASE_URL=.*//${DEV_REF}\\.`, "m"))) {
  throw new Error("DEV CLONE ONLY")
}

async function launchChromium() {
  const args = ["--autoplay-policy=no-user-gesture-required"]
  try {
    return await chromium.launch({ args })
  } catch (err) {
    const cache = join(process.env.HOME ?? "", "Library/Caches/ms-playwright")
    const shells = existsSync(cache) ? readdirSync(cache).filter((d) => d.startsWith("chromium_headless_shell-")) : []
    for (const s of shells.sort().reverse()) {
      const exe = join(cache, s, "chrome-headless-shell-mac-arm64", "chrome-headless-shell")
      if (existsSync(exe)) return chromium.launch({ executablePath: exe, args })
    }
    throw err
  }
}

// Just outside an edge of the element, so the marker never covers the label it points at. `in`: in its top right corner.
// `end`: where its words end, for a line that is as wide as the page.
async function markerOn(locator, caption, side = "above") {
  const n = await locator.count()
  const box = n === 1 ? await locator.boundingBox() : null
  if (!box) throw new Error(`marker matched ${n}, or has no box: "${caption}"`)
  const end = await locator.evaluate((el) => {
    const words = document.createRange()
    words.selectNodeContents(el)
    return words.getBoundingClientRect().right
  })
  const [x, y] = {
    above: [box.x + box.width / 2, box.y - 16],
    below: [box.x + box.width / 2, box.y + box.height + 22],
    end: [end + 28, box.y + box.height / 2],
    before: [box.x - 20, box.y + box.height / 2],
    after: [box.x + box.width + 24, box.y + box.height / 2],
    in: [box.x + box.width - 26, box.y + 26],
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

/** A signed-in page of one business. */
async function enter(business, { width, height, phone = false }) {
  const ctx = await browser.newContext({
    viewport: { width, height },
    deviceScaleFactor: DSF,
    isMobile: phone,
    hasTouch: phone,
  })
  await ctx.route(/^https?:\/\/(?!storage\.googleapis|firebasestorage)[^/]*(google|doubleclick)/, (r) => r.abort())
  const p0 = await ctx.newPage()
  await p0.goto(`${APP}/api/dev/login?callbackUrl=/admin/dashboard`, { waitUntil: "domcontentloaded" })
  await p0.waitForTimeout(2500)
  if (!p0.url().includes("/admin")) throw new Error(`dev-login did not reach /admin (at ${p0.url()})`)
  await p0.close()
  await ctx.addCookies([{ name: "djp_business", value: business, url: APP }])
  const page = await ctx.newPage()
  await page.route("**/api/**", (route) => {
    const read = ["GET", "HEAD", "OPTIONS"].includes(route.request().method())
    return read || route.request().url().endsWith("/api/admin/study/search") ? route.fallback() : route.abort()
  })
  const tidy = () => page.addStyleTag({ content: `nextjs-portal, [data-nextjs-toast] { display: none !important; }` })
  const open = async (path) => {
    await page.goto(`${APP}${path}`, { waitUntil: "networkidle" })
    await tidy()
    if (phone) {
      const wide = await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)
      if (wide > 0) console.warn(`  !! ${path} scrolls sideways by ${wide}px`)
    }
  }
  const search = async (words) => {
    await page.getByLabel("Search your courses").fill(words)
    await page.getByRole("button", { name: "Search", exact: true }).click()
    await page.waitForURL("**/admin/study/search")
    await page.getByText(/ in \d+ courses?$|^Nothing in your courses/).waitFor({ timeout: 30_000 })
    await tidy()
    // The small pictures on the screen.
    await page.waitForFunction(
      () =>
        [...document.querySelectorAll("main img")].every(
          (i) => i.getBoundingClientRect().top > innerHeight || (i.complete && i.naturalWidth > 0),
        ),
      undefined,
      { timeout: 60_000 },
    )
    await page.waitForTimeout(500)
    if (!page.url().endsWith("/admin/study/search")) throw new Error(`words in the address: ${page.url()}`)
  }
  return { ctx, page, open, search, main: page.locator("main") }
}

const card = (main, name) => main.locator("li > a").filter({ hasText: new RegExp(`^${name}`) })
const part = (main, name) => main.getByRole("heading", { name })

try {
  const desk = await enter(TRAILHEAD, { width: 1440, height: 1000 })
  {
    const { page, main, open, search, ctx } = desk
    await open("/admin/study")
    await shoot(page, "01-study-page.png", {
      title: "The Study page: search, or start from a body area",
      subtitle: "One box for all your courses, and one card for each body area.",
      markers: [
        [page.getByRole("button", { name: "Search", exact: true }), "Type a word, a test or an exercise.", "after"],
        [
          card(main, "Shoulder"),
          "How much you have about it, and how many questions your courses do not answer yet.",
          "in",
        ],
        [card(main, "General"), "What is not about one body area.", "in"],
      ],
    })

    await card(main, "Shoulder").click()
    await page.waitForURL("**/areas/shoulder")
    await page.getByRole("heading", { level: 1, name: "Shoulder" }).waitFor()
    await page.waitForLoadState("networkidle")
    await page.mouse.move(0, 0)
    await shoot(page, "02-shoulder.png", {
      title: "Everything about one body area, on one page",
      subtitle: "A press on a name opens it.",
      markers: [
        [part(main, /^Courses/), "Courses with pages about the shoulder, and how many.", "after"],
        [part(main, /^Topics/), "The topic pages about it.", "after"],
        [part(main, /^Questions/), "What to study next.", "after"],
        [
          main.getByRole("link", { name: "Open the gap list" }),
          "Here you can draft a post, or dismiss a question.",
          "before",
        ],
      ],
    })

    await open("/admin/study/areas/hip")
    await shoot(page, "03-nothing-yet.png", {
      title: "A body area with nothing yet",
      subtitle: "It says so, and says what to do next.",
      markers: [
        [main.getByRole("link", { name: "Add a course" }), "Goes to the place where you add a course.", "before"],
      ],
    })

    await open("/admin/study")
    await search("cubital tunnel nerve")
    await shoot(page, "04-search-results.png", {
      title: "Search: the places that match, course by course",
      subtitle: "Your words are marked. It also finds places that say the same in other words.",
      markers: [
        [page.getByRole("status").filter({ hasText: /places? in/ }), "How many places, in how many courses.", "end"],
        [main.locator("mark").nth(2), "The words you typed.", "below"],
        [main.locator("li a").first(), "Opens the course at this page.", "after"],
      ],
    })

    await page.getByLabel("Search your courses").fill("plantar fasciitis")
    await page.getByRole("button", { name: "Search", exact: true }).click()
    await page.getByText(/^Nothing in your courses/).waitFor({ timeout: 30_000 })
    await shoot(page, "05-nothing-found.png", {
      title: "When your courses do not have it",
      subtitle: "It says so, and does not show you pages about something else.",
      markers: [[main.getByRole("link", { name: "Ask a question" }), "Try it as a question instead.", "before"]],
    })

    await ctx.setOffline(true)
    await page.getByLabel("Search your courses").fill("rotator cuff")
    await page.getByRole("button", { name: "Search", exact: true }).click()
    const again = page.getByRole("button", { name: "Try again" })
    await again.waitFor({ timeout: 30_000 })
    await shoot(page, "06-no-connection.png", {
      title: "When the internet connection is lost",
      subtitle: "The page stays, and your words stay in the box.",
      markers: [
        [page.getByLabel("Search your courses"), "Nothing to type again.", "before"],
        [again, "Press this when the connection is back."],
      ],
    })
    await ctx.close()
  }

  const first = await enter(EMPTY, { width: 1440, height: 1000 })
  {
    const { page, main, open, ctx } = first
    await open("/admin/study")
    await shoot(page, "07-first-visit.png", {
      title: "The first visit, before there is a course",
      subtitle: "The page says what to do first, and the place to do it is on the same screen.",
      markers: [
        [main.getByText(/^No courses yet/), "What to do first, and what to do after that.", "end"],
        [main.getByRole("button", { name: "Choose a folder" }), "A folder becomes a course.", "after"],
      ],
    })
    await open("/admin/study/courses/00000000-0000-4000-8000-000000000000")
    await shoot(page, "08-not-here-any-more.png", {
      title: "An old link, to a course that was deleted",
      subtitle: "Plain words, and a way back.",
      markers: [[page.getByRole("link", { name: "Back to Study" }), "Takes you back to your courses.", "before"]],
    })
    await ctx.close()
  }

  const phone = await enter(TRAILHEAD, { width: 390, height: 844, phone: true })
  {
    const { page, main, open, search, ctx } = phone
    await open("/admin/study")
    await shoot(page, "09-phone-study.png", {
      scale: 1.5,
      title: "Study on a phone",
      subtitle: "The same page, made to fit a small screen.",
      markers: [
        [page.getByText("Search your courses", { exact: true }), "The same search.", "end"],
        [card(main, "Shoulder"), "The same body areas.", "in"],
      ],
    })
    await search("cubital tunnel nerve")
    await shoot(page, "10-phone-search.png", {
      scale: 1.5,
      title: "Search on a phone",
      subtitle: "The keyboard goes away, so you can see the results.",
      markers: [
        [page.getByRole("status").filter({ hasText: /places? in/ }), "How many places it found.", "end"],
        [main.locator("li a").first(), "Opens the course at this page.", "after"],
      ],
    })
    await ctx.close()
  }

  const listening = await enter(NORTHCREST, { width: 390, height: 844, phone: true })
  {
    const { page, open, ctx } = listening
    await open(`/admin/study/courses/${WITH_AUDIO}`)
    await page.getByRole("tab", { name: "Listen" }).click()
    const audio = page.locator("audio")
    await audio.evaluate((a) => a.play())
    await page.waitForTimeout(2500)
    await page.locator("nav[aria-label=Chapters] button").nth(1).click()
    await page.waitForTimeout(1500)
    await page.evaluate(() => scrollBy(0, 2600))
    await page.waitForTimeout(800)
    await shoot(page, "11-phone-listen.png", {
      scale: 1.5,
      title: "Listen and read along on a phone",
      subtitle: "The player stays at the top while you scroll through the words.",
      markers: [
        [audio, "Always in view.", "before"],
        [page.getByRole("button", { name: /Back 15/ }), "Missed something? Go back 15 seconds.", "before"],
      ],
    })
    await ctx.close()
  }
} finally {
  await browser.close()
}
