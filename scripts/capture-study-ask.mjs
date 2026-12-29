// Captures "Ask your courses" in Study (P6.2) on the REAL dev app: the waiting state, an answer, "not covered", the
// recent questions with one opened, and a phone.
//
//   npm run dev                                                # port 3050, from the study worktree
//   node scripts/capture-study-ask.mjs <words.json>            # asks nothing: the list, a phone, a lost connection
//   REPLIES=<folder> node scripts/capture-study-ask.mjs <…>    # asks nothing: plays back reply-1.json to reply-3.json
//   node scripts/capture-study-ask.mjs <words.json> --pay      # asks 3 real questions, for real money (lib/study/estimate.ts)
//
// LIGHT ONLY (admin). DEV CLONE ONLY. With --pay it leaves 3 questions in "Trailhead Strength & Conditioning". Each is
// sent by one press and never pressed again, whatever goes wrong: a second press is a second bill.
// <words.json> holds the words of the courses, which do not belong in this repository:
//   { "answered": a question, "notCovered": a question, "onePart": { "question", "area": its code, "course": its id },
//     "lost": a question that is not in the list yet, typed while the browser is offline }
// The pictures without notes, where the notes go, and the replies are kept in RAW (a temporary folder unless it is set).

import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { chromium } from "playwright"
import { annotate } from "./_annotate-lib.mjs"

const DEV_REF = "anjvztjiokcgiyhobknq"
const APP = process.env.APP ?? "http://localhost:3050"
const OUT = "screenshots/study-p6"
const RAW = process.env.RAW ?? mkdtempSync(join(tmpdir(), "study-ask-"))
const DSF = 2
const BUSINESS = "82d5b238-1653-4a04-9d2d-2f65e5a8c225" // Trailhead Strength & Conditioning
const PAY = process.argv.includes("--pay")
const REPLIES = process.env.REPLIES
if (PAY && REPLIES) throw new Error("either --pay or REPLIES")
const { answered, notCovered, onePart, lost } = JSON.parse(readFileSync(process.argv[2], "utf8"))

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
// A marker is taller than a small line of text: `past` is the longer line above it, which "after" must clear too.
async function markerOn(locator, caption, side = "above", past = locator) {
  const n = await locator.count()
  const box = n ? await locator.first().boundingBox() : null
  if (n !== 1) console.warn(`  !! MARKER MATCHED ${n}: "${caption.slice(0, 60)}"`)
  if (!box) {
    console.warn(`  !! MARKER HAS NO BOX: "${caption.slice(0, 60)}"`)
    return { x: 100, y: 100, caption }
  }
  const middle = box.y + box.height / 2
  const beyond = await past.first().boundingBox()
  const right = Math.max(box.x + box.width, beyond ? beyond.x + beyond.width : 0)
  const [x, y] = {
    above: [box.x + box.width / 2, box.y - 16],
    before: [box.x - 24, middle],
    after: [right + 24, middle],
  }[side]
  return { x: Math.round(x * DSF), y: Math.round(y * DSF), caption }
}

/** Takes the page as it stands and burns the notes in. */
async function shoot(page, file, { markers, ...notes }) {
  const at = await Promise.all(markers.map((m) => markerOn(...m)))
  await page.screenshot({ path: join(RAW, file) })
  writeFileSync(join(RAW, `${file}.json`), JSON.stringify({ ...notes, markers: at }, null, 2))
  await annotate(join(RAW, file), `${OUT}/${file}`, { ...notes, markers: at })
  console.log(`  ${file} done`)
}

mkdirSync(OUT, { recursive: true })
console.log(`raw pictures in ${RAW}`)
const browser = await launchChromium()
const ctx = await browser.newContext({ viewport: { width: 1440, height: 1000 }, deviceScaleFactor: DSF })

try {
  const p0 = await ctx.newPage()
  await p0.goto(`${APP}/api/dev/login?callbackUrl=/admin/dashboard`, { waitUntil: "domcontentloaded" })
  await p0.waitForTimeout(2500)
  if (!p0.url().includes("/admin")) throw new Error(`dev-login did not reach /admin (at ${p0.url()})`)
  await p0.close()
  await ctx.addCookies([{ name: "djp_business", value: BUSINESS, url: APP }])
  const page = await ctx.newPage()

  let sent = 0
  let sentAt = 0
  // Not the OPTIONS request of "Look again", which asks nothing.
  const isAsk = (r) => r.url().endsWith("/api/admin/study/ask") && r.method() === "POST"
  page.on("request", (r) => {
    if (!isAsk(r)) return
    sentAt = Date.now()
    console.log(`  question ${++sent} sent`)
  })
  page.on("response", async (r) => {
    if (!isAsk(r.request())) return
    console.log(`  question ${sent}: ${r.status()} after ${((Date.now() - sentAt) / 1000).toFixed(1)} s`)
    writeFileSync(join(RAW, `reply-${sent}.json`), await r.text())
  })

  if (REPLIES) {
    await page.route("**/api/admin/study/ask", async (route) => {
      await new Promise((ok) => setTimeout(ok, 1500))
      const body = readFileSync(join(REPLIES, `reply-${sent}.json`), "utf8")
      await route.fulfill({ status: 200, contentType: "application/json", body })
    })
  }

  const open = async () => {
    await page.goto(`${APP}/admin/study/ask`, { waitUntil: "networkidle" })
    await page.addStyleTag({ content: `nextjs-portal, [data-nextjs-toast] { display: none !important; }` })
  }
  const box = page.getByLabel("Ask your courses")
  const ask = page.getByRole("button", { name: "Ask", exact: true })
  const answer = page.locator("section[aria-labelledby=answer-to]")
  const status = page.getByRole("status").filter({ hasText: "Reading your courses" })
  const recent = page.locator("section[aria-labelledby=recent-questions]")
  /** The answer, or the problem that came instead of one: then it stops, and nothing is pressed again. */
  const outcome = async () => {
    const problem = page.locator("main").getByRole("alert")
    await answer.or(problem).first().waitFor({ timeout: 180_000 })
    if (await problem.count()) throw new Error(`no answer: ${await problem.textContent()}`)
  }
  const pictures = async (where) => {
    const imgs = where.locator("img")
    for (let i = 0; i < (await imgs.count()); i++) {
      await imgs.nth(i).scrollIntoViewIfNeeded()
      await imgs.nth(i).evaluate((img) => img.complete || new Promise((ok) => (img.onload = img.onerror = ok)))
    }
  }

  await open()
  if (PAY || REPLIES) {
    // By keyboard.
    await box.focus()
    await page.keyboard.type(answered)
    await page.keyboard.press("Enter")
    await status.waitFor()
    await page.waitForTimeout(300) // the button fades out
    await shoot(page, "01-waiting.png", {
      title: "While it reads",
      subtitle: "The question is sent once. Pressing again does nothing until the answer is there.",
      markers: [
        [box, "Your question stays here until it is answered."],
        [status, "What is happening, and that you need not wait here.", "before"],
      ],
    })
    await outcome()
    await pictures(answer)
    await answer.evaluate((el) => window.scrollTo(0, el.getBoundingClientRect().top + scrollY - 310))
    const courses = answer.getByRole("list", { name: "Courses" }).first()
    await shoot(page, "02-answer.png", {
      title: "An answer, only from your courses",
      subtitle: "Every point shows its slide, its course and its source.",
      markers: [
        [answer.getByRole("heading"), "The question you asked.", "before"],
        [answer.getByRole("button", { name: /^Enlarge/ }).first(), "Press a picture to see it large.", "before"],
        [courses.getByRole("listitem").last(), "The courses that say it.", "after"],
        [courses.locator("xpath=..").getByRole("link").last(), "Opens the file at that page.", "after"],
        [page.locator("#question-about"), "Where the answer comes from.", "before"],
      ],
    })

    // With the mouse.
    await box.fill(notCovered)
    await ask.click()
    await status.waitFor()
    await outcome()
    await page.evaluate(() => window.scrollTo(0, 0))
    await page.waitForTimeout(500)
    await shoot(page, "03-not-covered.png", {
      title: "When your courses do not cover it",
      subtitle: "It says so, and makes nothing up.",
      markers: [
        [
          answer.getByText("Your courses don't cover this. Nothing was guessed."),
          "No answer is better than a guess.",
          "before",
        ],
        [recent.getByText("Not covered").nth(1), "It is kept, so you can find it again.", "after"],
      ],
    })

    // Asked of one part, on a phone.
    await page.setViewportSize({ width: 390, height: 1100 })
    await page.getByLabel("Body area").selectOption(onePart.area)
    await page.getByLabel("Course", { exact: true }).selectOption(onePart.course)
    await box.fill(onePart.question)
    await ask.click()
    await status.waitFor()
    await outcome()
    await pictures(answer)
    await answer.evaluate((el) => window.scrollTo(0, el.getBoundingClientRect().top + scrollY - 80))
    await page.waitForTimeout(500)
    await shoot(page, "05-phone-answer.png", {
      scale: 1.5,
      title: "The answer on a phone",
      subtitle: "Everything is in one column, the picture above its words.",
      markers: [
        [answer.getByText(/^Only in:/), "It was asked of this part only.", "after"],
        [answer.getByRole("button", { name: /^Enlarge/ }).first(), "Tap a picture to see it large.", "after"],
        [answer.getByRole("link").first(), "Opens the file at that page.", "after"],
      ],
    })
    await page.setViewportSize({ width: 1440, height: 1000 })
    await open()
  }

  const row = recent.getByRole("button", { name: onePart.question })
  const notes = {
    title: "What you asked before",
    subtitle: "Press a question to read its answer again. That costs nothing.",
  }
  await row.click()
  const opened = page.locator(`[id="${await row.getAttribute("aria-controls")}"]`)
  await pictures(opened)
  const again = recent.getByText(/^Asked \d+ times$/).first()
  await page.evaluate(() => window.scrollTo(0, 420))
  await page.waitForTimeout(500)
  await shoot(page, "04-recent-questions.png", {
    ...notes,
    markers: [
      [row, "Opens and closes the answer.", "before"],
      [recent.getByText(/^Only in:/).first(), "It was asked of this part only.", "after", row.locator("span")],
      [opened.getByRole("link").first(), "The same sources as before.", "after"],
      [
        opened.getByRole("button", { name: "Ask again" }),
        "Puts the question in the box. It does not send it.",
        "after",
      ],
      [again, "You asked nearly the same thing before.", "after", again.locator("xpath=ancestor::td//button/span")],
    ],
  })

  await page.setViewportSize({ width: 390, height: 1100 })
  await open()
  const wide = await page.locator("main").evaluate((el) => el.scrollWidth - el.clientWidth)
  if (wide > 0) console.warn(`  !! the page scrolls sideways by ${wide}px`)
  for (const b of await page.locator("main a, main button, main select").all()) {
    const size = await b.boundingBox()
    if (size && size.height < 44) console.warn(`  !! ${size.height}px tall on a phone: ${await b.textContent()}`)
  }
  await shoot(page, "06-phone.png", {
    scale: 1.5,
    title: "On a phone",
    subtitle: "The three pages of Study, the box and the list.",
    markers: [
      [page.getByLabel("Course", { exact: true }), "Ask one course or one body area only, if you like."],
      [recent.getByRole("heading"), "What you asked before.", "after"],
    ],
  })

  // The browser is offline, so nothing is asked.
  await page.setViewportSize({ width: 1440, height: 1000 })
  await open()
  await page.unrouteAll()
  await ctx.setOffline(true)
  if (await page.evaluate(() => navigator.onLine)) throw new Error("not offline: the question would be sent")
  await box.fill(lost)
  await ask.click()
  const problem = page.locator("main").getByRole("alert")
  const lookAgain = page.getByRole("button", { name: "Look again" })
  await lookAgain.click()
  const stillGone = page.getByRole("status").filter({ hasText: "Still no connection." })
  await stillGone.waitFor()
  await page.evaluate(() => window.scrollTo(0, 0))
  await page.waitForTimeout(500)
  await shoot(page, "07-connection-lost.png", {
    title: "Without a connection",
    subtitle: "The question may still be answered and paid for, so it is not asked a second time.",
    markers: [
      [problem, "What happened, and what to do.", "before"],
      [lookAgain, "Reads the list below again. It asks nothing.", "after"],
      [stillGone, "Pressed while the connection was still gone.", "before"],
      [box, "Your question is still here."],
    ],
  })
  console.log(`questions ${REPLIES ? "played back" : "sent"}: ${sent - 1}`)
} finally {
  await browser.close()
}
