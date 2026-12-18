// Captures the top block of a course page on the REAL dev app.
//
//   npm run dev        # port 3050, from the study worktree
//   node scripts/capture-study-overview.mjs cost     # P3.2: a course with no overview yet, and the box with the cost
//   node scripts/capture-study-overview.mjs switch   # P3.3: the switch on Overview and on Listen, wide and on a phone
//   node scripts/capture-study-overview.mjs finished # P3.5: a finished overview, a picture shown large, and a phone
//   node scripts/capture-study-overview.mjs slides   # P4.3: the Slides tab, a phone, and a printed page (needs pdftoppm)
//   node scripts/capture-study-overview.mjs changed  # P4.4: the notice that the files have changed, wide and on a phone
//   node scripts/capture-study-overview.mjs report   # P4.1: the Report tab, a chapter, a phone, and a printed page (needs pdftoppm)
//   node scripts/capture-study-overview.mjs listen   # P4.2: the Listen tab, the words, and a phone while it plays
//
// "cost" and "switch" need a course with no overview yet; "finished", "slides" and "changed" need one that has been made,
// and "report" needs a finished report too. "listen" needs finished audio, and plays it.
// STUDY_COURSE=<id> picks another course.
//
// LIGHT ONLY (admin). DEV CLONE ONLY. It can start nothing: it opens the box and presses Cancel. Read-only, except
// "changed", which moves one file to another module with the page's own menu, and moves it back.

import { execFileSync } from "node:child_process"
import { mkdirSync, existsSync, readdirSync, readFileSync, rmSync } from "node:fs"
import { join } from "node:path"
import { chromium } from "playwright"
import { annotate } from "./_annotate-lib.mjs"

const DEV_REF = "anjvztjiokcgiyhobknq"
const APP = process.env.APP ?? "http://localhost:3050"
const SHOTS = process.argv[2]
if (!["cost", "switch", "finished", "slides", "changed", "report", "listen"].includes(SHOTS)) {
  throw new Error('Say which shots: "cost", "switch", "finished", "slides", "changed", "report" or "listen"')
}
const OUT =
  {
    cost: "screenshots/study-p3.2",
    slides: "screenshots/study-p4.3",
    changed: "screenshots/study-p4.4",
    report: "screenshots/study-p4.1",
    listen: "screenshots/study-p4.2",
  }[SHOTS] ?? "screenshots/study-p3.3"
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

async function costShots(page, block, make) {
  await page.mouse.move(4, 4)
  await page.waitForTimeout(400)
  await page.screenshot({ path: `${OUT}/.raw-01.png` })
  await annotate(`${OUT}/.raw-01.png`, `${OUT}/01-no-overview-yet.png`, {
    title: "A course with no overview yet",
    subtitle: "The new Overview block sits above the modules. Nothing is written until you ask for it.",
    markers: [
      await markerOn(block.getByText(/A short summary/), "What the overview will be.", { before: true }),
      await markerOn(make, "Opens a box that shows the cost first."),
    ],
  })
  console.log("  01 done")

  await make.click()
  const dialog = page.getByRole("dialog")
  const cost = dialog.getByText(/^This will cost/)
  await cost.waitFor({ timeout: 30000 })
  console.log(`  ${await cost.textContent()}`)
  await page.waitForTimeout(400)
  await page.screenshot({ path: `${OUT}/.raw-02.png` })
  await annotate(`${OUT}/.raw-02.png`, `${OUT}/02-cost-first.png`, {
    title: "The cost is shown before anything is spent",
    subtitle: "Worked out from this course's own files.",
    markers: [
      await markerOn(cost, "About what this course's overview will cost.", { before: true }),
      await markerOn(dialog.getByText(/not been read yet/), "Files that will be missing from it.", { before: true }),
      await markerOn(dialog.getByRole("button", { name: "Make overview" }), "Only this button starts it."),
    ],
  })
  await dialog.getByRole("button", { name: "Cancel" }).click()
  await dialog.waitFor({ state: "detached" })
  console.log("  02 done (closed with Cancel, nothing started)")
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

async function switchShots(page, block, make) {
  const tab = (name) => block.getByRole("tab", { name })
  const soon = block.getByRole("tabpanel")
  const before = { before: true }

  await shoot(page, "01-switch-on-overview.png", {
    title: "Four ways to study a course",
    subtitle: "The open one is dark. Overview works now.",
    markers: [
      [tab("Overview"), "The open tab.", before],
      [tab("Listen"), "Press another to switch to it."],
      [make, "Belongs to Overview only. It shows the cost first."],
    ],
  })
  await tab("Listen").click()
  await shoot(page, "02-listen-coming-soon.png", {
    title: "The other three are coming",
    subtitle: "Report, Listen and Slides each say what they will be.",
    markers: [
      [tab("Listen"), "Listen is open now."],
      [soon, "What it will be.", before],
    ],
  })

  await page.setViewportSize({ width: 390, height: 844 })
  await tab("Overview").click()
  const phone = { scale: 1.5 }
  await block.evaluate((el) => window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 110))
  await shoot(page, "03-phone-overview.png", {
    ...phone,
    title: "On a phone",
    subtitle: "Two by two, so every name fits.",
    markers: [
      [tab("Overview"), "The open tab.", before],
      [make, "Shows the cost first.", before],
    ],
  })
  await tab("Listen").click()
  await shoot(page, "04-phone-listen.png", {
    ...phone,
    title: "On a phone: Listen",
    subtitle: "Coming soon.",
    markers: [[tab("Listen"), "Listen is open now.", before]],
  })
}

/** Every picture on the screen has loaded, so none is caught half drawn. */
const picturesLoaded = (page) =>
  page.waitForFunction(() =>
    [...document.querySelectorAll("img")]
      .filter((i) => {
        const box = i.getBoundingClientRect()
        return box.width > 0 && box.bottom > 0 && box.top < innerHeight
      })
      .every((i) => i.complete && i.naturalWidth > 0),
  )

async function finishedShots(page, block) {
  const before = { before: true }
  const toTop = (locator, gap) =>
    locator.evaluate((el, gap) => window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - gap), gap)
  const rows = block.getByRole("listitem")
  const withPicture = rows.filter({ has: page.getByRole("button", { name: /^Enlarge/ }) })
  const picture = withPicture.first().getByRole("button", { name: /^Enlarge/ })
  const source = withPicture.first().getByRole("link").first()

  await toTop(block, 90)
  await picturesLoaded(page)
  await shoot(page, "05-finished-overview.png", {
    title: "A finished overview",
    subtitle: "The whole course first, then each module.",
    markers: [
      [block.getByRole("heading", { name: "The whole course" }), "Starts with the whole course.", before],
      [picture, "The picture the point came from. Press it to see it large.", before],
      [source, "Opens the file it came from.", before],
    ],
  })

  await picture.click()
  const dialog = page.getByRole("dialog")
  await dialog.getByRole("link", { name: "Open the source" }).waitFor()
  await picturesLoaded(page)
  await shoot(page, "06-picture-large.png", {
    title: "A picture, shown large",
    subtitle: "Read it without leaving the overview.",
    markers: [
      [dialog.getByRole("heading"), "The file it came from.", before],
      [dialog.locator("p").first(), "The point it belongs to.", before],
      [dialog.getByRole("link", { name: "Open the source" }), "Opens that file in full."],
    ],
  })
  await page.keyboard.press("Escape")
  await dialog.waitFor({ state: "detached" })
  await picture.blur() // closing with the keyboard leaves its focus ring on

  await page.setViewportSize({ width: 390, height: 844 })
  await toTop(block, 90)
  await picturesLoaded(page)
  await shoot(page, "07-phone-finished.png", {
    scale: 1.5,
    title: "On a phone",
    subtitle: "The picture sits above its point.",
    markers: [
      [picture, "Press it to see it large.", before],
      [source, "Opens the file it came from.", before],
    ],
  })
}

/** One page of a print page's PDF, at 150 dots an inch, as .raw-page.png. */
async function printedPage(page, what, n, paperSize) {
  const paper = await page.context().newPage()
  await paper.addInitScript(() => (window.print = () => (window.printAsked = true)))
  await paper.goto(`${APP}/admin/study/courses/${COURSE}/${what}/print`, { waitUntil: "domcontentloaded" })
  await paper.waitForFunction(() => window.printAsked, null, { timeout: 60000 })
  const pdf = join(OUT, ".raw-print.pdf")
  await paper.pdf({ path: pdf, ...paperSize })
  execFileSync("pdftoppm", [
    "-r",
    "150",
    "-f",
    `${n}`,
    "-l",
    `${n}`,
    "-singlefile",
    "-png",
    pdf,
    join(OUT, ".raw-page"),
  ])
}

async function slideShots(page, block) {
  const before = { before: true }
  const toTop = () => block.evaluate((el) => window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 80))
  await block.getByRole("tab", { name: "Slides" }).click()
  const deck = block.getByRole("group", { name: "Slides" })
  const button = (name) => deck.getByRole("button", { name })
  const place = deck.getByRole("status")
  const source = deck.getByRole("link", { name: /\.(pdf|jpe?g|png|heic)/i })

  await toTop()
  await shoot(page, "01-module-title.png", {
    title: "Each module opens with its name",
    subtitle: "The slides are made from the finished overview. There is nothing to pay and nothing to wait for.",
    markers: [
      [deck.getByRole("heading"), "The module."],
      [deck.getByText(/^\d+ slides?$/), "How many slides it has.", before],
      [button("Next"), "Next slide. The arrow keys work too."],
    ],
  })

  // The last slide: one of the course's own.
  while ((await button("Next").getAttribute("aria-disabled")) !== "true") await button("Next").click()
  await button("Next").blur()
  await toTop()
  await picturesLoaded(page)
  await page.setViewportSize({ width: 1440, height: 1200 })
  await toTop()
  await shoot(page, "02-slide.png", {
    title: "One of the course's own slides",
    subtitle: "The picture is large, with the points made from it underneath.",
    markers: [
      [place, "Where you are in the slides."],
      [deck.getByRole("listitem").first(), "The points made from this picture.", before],
      [source, "Opens the file it came from.", before],
      [button("Full screen"), "Fills the screen. Escape leaves it."],
      [deck.getByRole("link", { name: "Save as PDF" }), "Opens the slides for printing, in a new tab."],
    ],
  })

  await page.setViewportSize({ width: 390, height: 844 })
  await toTop()
  await picturesLoaded(page)
  await shoot(page, "03-phone.png", {
    scale: 1.5,
    title: "On a phone",
    subtitle: "Swipe left for the next slide and right for the one before.",
    markers: [
      [place, "Where you are in the slides."],
      [deck.getByRole("listitem").first(), "The points made from this picture.", before],
    ],
  })

  // Page 2: the first picture of the first module.
  await printedPage(page, "slides", 2, { format: "Letter", landscape: true })
  const inches = (x, y) => ({ x: x * 150, y: y * 150 })
  await annotate(join(OUT, ".raw-page.png"), `${OUT}/04-printed-page.png`, {
    title: "One printed page",
    subtitle: "One slide on each page, on its side. No menu and no buttons.",
    markers: [
      { ...inches(3.3, 2.2), caption: "The picture gets smaller when there are many points." },
      { ...inches(0.14, 5.05), caption: "Every point is on the same page as its picture." },
      { ...inches(10.1, 7.55), caption: "The slide's number." },
    ],
  })
  console.log("  04-printed-page.png done")
}

async function changedShots(page, block) {
  const before = { before: true }
  const toTop = () => block.evaluate((el) => window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - 90))
  const notice = block.getByText("Your files have changed since this was made.")
  const FILE = process.env.STUDY_FILE ?? "Calves risk.png"
  const FROM = process.env.STUDY_FROM ?? "AI INJURIES"
  const TO = process.env.STUDY_TO ?? "AI INJURIES / SHOULDER"
  const move = async (to) => {
    await page.getByRole("button", { name: `Move ${FILE}`, exact: true }).click()
    const saved = page.waitForResponse((r) => r.request().method() === "PATCH" && r.url().includes("/study/files/"))
    await page.getByRole("menuitem", { name: to, exact: true }).click()
    const reply = await saved
    if (!reply.ok()) throw new Error(`moving to "${to}" answered ${reply.status()}`)
    console.log(`  moved ${FILE} to ${to}`)
  }
  const toastsGone = () => page.waitForFunction(() => !document.querySelector("[data-sonner-toast]"))

  if (await notice.count()) throw new Error("the notice is there before anything was moved")
  await page.setViewportSize({ width: 1440, height: 1000 })
  await move(TO)
  try {
    // No reload: the page works it out again after a move.
    await notice.waitFor({ timeout: 30000 })
    await toastsGone()
    await toTop()
    await picturesLoaded(page)
    const again = block.getByRole("button", { name: "Make again" })
    await shoot(page, "01-overview-out-of-date.png", {
      title: "The files have changed since the overview was made",
      subtitle: `One file, "${FILE}", was moved from one module to the other.`,
      markers: [
        [notice, "Says it is out of date, and which modules are different now.", before],
        [again, "Writes it again. It shows the cost first."],
        [block.getByRole("heading", { name: "The whole course" }), "The old overview is still there to read.", before],
      ],
    })

    await again.click()
    const dialog = page.getByRole("dialog")
    const cost = dialog.getByText(/^This will cost/)
    await cost.waitFor({ timeout: 30000 })
    console.log(`  Make again: "${await cost.textContent()}" (closed with Cancel)`)
    await dialog.getByRole("button", { name: "Cancel" }).click()
    await dialog.waitFor({ state: "detached" })

    await block.getByRole("tab", { name: "Slides" }).click()
    await toTop()
    await picturesLoaded(page)
    await shoot(page, "03-slides-out-of-date.png", {
      title: "The Slides tab says so too",
      subtitle: "The slides are made from the overview, so they are out of date with it.",
      markers: [
        [notice, "The same notice.", before],
        [block.getByText(/^To bring the slides up to date/), "Where to go to make it again.", before],
        [block.getByRole("group", { name: "Slides" }).getByRole("status"), "The slides still work."],
      ],
    })

    await page.setViewportSize({ width: 390, height: 844 })
    await block.getByRole("tab", { name: "Overview" }).click()
    await toTop()
    await picturesLoaded(page)
    await shoot(page, "02-phone-out-of-date.png", {
      scale: 1.5,
      title: "On a phone",
      subtitle: "The button sits under the words.",
      markers: [
        [notice, "Says it is out of date, and which modules are different now.", before],
        [again, "Writes it again. It shows the cost first.", before],
      ],
    })
  } finally {
    await page.setViewportSize({ width: 1440, height: 1000 })
    await page.keyboard.press("Escape")
    await move(FROM)
  }
  await notice.waitFor({ state: "detached", timeout: 30000 })
  console.log("  moved back, and the notice is gone")
}

async function reportShots(page, block) {
  const before = { before: true }
  const toTop = (locator, gap) =>
    locator.evaluate((el, gap) => window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - gap), gap)
  await block.getByRole("tab", { name: "Report" }).click()
  const panel = block.getByRole("tabpanel")
  const contents = panel.getByRole("navigation", { name: "In this report" })
  const heading = (level, n = 0) => panel.getByRole("heading", { level }).nth(n)

  await toTop(block, 90)
  await shoot(page, "01-report-top.png", {
    title: "The report, to read from start to finish",
    subtitle: "Each module of the course, then one chapter for each file.",
    markers: [
      [contents.getByRole("link").first(), "What is in it. Press a name to jump there.", before],
      [panel.getByRole("link", { name: "Save as PDF" }), "Opens the report for printing, in a new tab.", before],
      [panel.getByRole("button", { name: "Make again" }), "Writes it again. It shows the cost first.", before],
      [heading(3), "A module, then its chapters.", before],
    ],
  })

  // The second module's first chapter, reached by its link in the contents.
  await contents.getByRole("link").nth(1).click()
  const chapter = panel
    .locator("section section")
    .filter({ has: page.getByText("What it teaches") })
    .nth(1)
  // The second paragraph: the first can be one line, and then its marker and its source's marker overlap.
  await toTop(heading(3, 1), 100)
  await shoot(page, "02-chapter.png", {
    title: "One chapter",
    subtitle: "Facts from the same page are joined into a paragraph.",
    markers: [
      [chapter.getByRole("heading", { level: 4 }), "The chapter is named after its file.", before],
      [
        chapter
          .locator("p")
          .filter({ hasNot: page.getByRole("link") })
          .nth(1),
        "A paragraph.",
        before,
      ],
      [chapter.getByRole("link").nth(1), "Where it came from. Opens the file at that page.", before],
    ],
  })

  await page.setViewportSize({ width: 390, height: 844 })
  await toTop(block, 90)
  await shoot(page, "03-phone.png", {
    scale: 1.5,
    title: "On a phone",
    subtitle: "The same report, one column.",
    markers: [
      [contents.getByRole("link").first(), "Press a name to jump there.", before],
      [panel.getByRole("link", { name: "Save as PDF" }), "Opens the report for printing.", before],
    ],
  })

  await printedPage(page, "report", 1, { preferCSSPageSize: false, format: "A4" })
  const inches = (x, y) => ({ x: x * 150, y: y * 150 })
  await annotate(join(OUT, ".raw-page.png"), `${OUT}/04-printed-page.png`, {
    title: "The first printed page",
    subtitle: "No menu and no buttons. Sources are plain words, so they can be read on paper.",
    markers: [
      { ...inches(0.45, 0.85), caption: "The course, and the day the report was made." },
      { ...inches(0.45, 3.35), caption: "A paragraph, with its source under it." },
    ],
  })
  console.log("  04-printed-page.png done")
}

async function listenShots(page, block) {
  const before = { before: true }
  const toTop = (locator, gap) =>
    locator.evaluate((el, gap) => window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - gap), gap)
  await block.getByRole("tab", { name: "Listen" }).click()
  const panel = block.getByRole("tabpanel")
  const player = panel.locator("audio")
  const chapters = panel.getByRole("navigation", { name: "Chapters" }).getByRole("button")
  const button = (name) => panel.getByRole("button", { name })
  /** The real sound, playing: the time has to move by itself. */
  const isPlaying = () =>
    page.waitForFunction(() => {
      const el = document.querySelector("audio")
      return !el.paused && el.readyState >= 3 && el.currentTime > 0 && el.duration > 0
    })
  const now = () => player.evaluate((el) => ({ at: el.currentTime, of: el.duration, src: new URL(el.currentSrc).host }))

  await page.setViewportSize({ width: 1440, height: 1200 })
  await toTop(block, 90)
  await chapters.nth(1).click()
  await isPlaying()
  console.log("  playing", await now())
  await player.evaluate((el) => el.pause())
  await shoot(page, "01-listen.png", {
    title: "The course, read aloud",
    subtitle: "Made from the finished report. One voice, with the same chapters.",
    markers: [
      [player, "Play, pause, and move along the line."],
      [button("Back 15 s"), "Missed something? Go back 15 seconds.", before],
      [button("1.25×"), "Listen faster."],
      [panel.getByRole("link", { name: "Download" }), "Keep the file, to listen with no internet."],
      [chapters.nth(1), "The chapter being read is dark. Press any chapter to go there.", before],
    ],
  })

  const section = panel.locator("section").nth(1)
  await toTop(section, 100)
  await shoot(page, "02-words.png", {
    title: "The words are underneath",
    subtitle: "Everything the voice says, with where it came from.",
    markers: [
      [section.getByRole("heading").first(), "The chapter being read is marked Now.", before],
      [section.locator("p").first(), "What the voice says.", before],
      [section.getByRole("link").nth(1), "Opens the file it came from.", before],
    ],
  })

  await page.setViewportSize({ width: 390, height: 844 })
  await chapters.nth(2).click()
  await isPlaying()
  await page.waitForTimeout(2500)
  console.log("  playing on a phone width", await now())
  await toTop(panel, 90)
  await shoot(page, "03-phone-playing.png", {
    scale: 1.5,
    title: "On a phone, playing",
    subtitle: "Large buttons. The chapter being read is dark.",
    markers: [
      [button("Forward 15 s"), "Skip 15 seconds."],
      [chapters.nth(2), "Being read now.", before],
    ],
  })
  await player.evaluate((el) => el.pause())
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

  // Nothing may be started from here: a POST to the generate route is stopped before it leaves the browser.
  await page.route("**/api/admin/study/courses/*/generate*", (route) => {
    if (route.request().method() === "GET") return route.continue()
    console.warn("  !! BLOCKED a POST to the generate route")
    return route.abort()
  })
  const block = page.getByRole("region", { name: "Study this course" })
  const make = block.getByRole("button", { name: "Make overview" })
  const again = block.getByRole("button", { name: "Make again" })
  // Whatever the course's state, its block is on the page; only then is a missing button an answer, not a slow page.
  await block.getByRole("tab", { name: "Overview" }).waitFor({ timeout: 30000 })
  const shotsOfFinished = {
    finished: finishedShots,
    slides: slideShots,
    changed: changedShots,
    report: reportShots,
    listen: listenShots,
  }[SHOTS]
  if (shotsOfFinished) {
    if (!(await again.count())) throw new Error(`"${SHOTS}" needs a course whose overview is made. This one has none.`)
    await shotsOfFinished(page, block)
  } else {
    if (!(await make.count())) {
      throw new Error(
        `"${SHOTS}" needs a course with no overview yet. This one has been started or made: set STUDY_COURSE to another.`,
      )
    }
    if (SHOTS === "cost") await costShots(page, block, make)
    else await switchShots(page, block, make)
  }
} finally {
  for (const f of readdirSync(OUT).filter((f) => f.startsWith(".raw-"))) rmSync(join(OUT, f), { force: true })
  await browser.close()
}
