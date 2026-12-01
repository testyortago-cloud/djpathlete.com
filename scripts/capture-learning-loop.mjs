// Photographs the generator's learning loop (2026-12-01) on the REAL app, signed in as the owner:
//   dialogs  the AI Generate dialog for a client with no equipment listed, before and after a default list is set,
//            and the "Default Equipment" field on Settings > AI Program Policy
//   edits    a rep change and a cleared day, made through the real routes, so the log shows each kind (no shot)
//   builder  the one-click block offer after taking an exercise out of a program
//   card     "Learned from your edits": the lessons, the Block buttons, what the latest programs did, the log
//
//   AUTH_TRUST_HOST=true npx next dev --webpack --port 3062     (a symlinked node_modules panics Turbopack)
//   APP=http://localhost:3062 node scripts/capture-learning-loop.mjs [dialogs] [edits] [builder] [card]
//
// DEV CLONE ONLY. It makes real edits through the real routes (a rep change, a cleared day, a removed exercise,
// a block, the default equipment list) and then puts the program rows back and removes the block. The change-log
// rows those edits wrote are left: they are the subject of the "card" shots.

import { cpSync, mkdirSync, readFileSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { chromium } from "playwright"
import { encode } from "next-auth/jwt"
import { createClient } from "@supabase/supabase-js"
import { annotate } from "./_annotate-lib.mjs"

const DEV_REF = "anjvztjiokcgiyhobknq"
const APP = process.env.APP ?? "http://localhost:3062"
const OUT = "screenshots/learning-loop"
// Shots are written outside the project first: a new file under the project reloads the dev server's page.
const WORK = path.join(tmpdir(), `learning-loop-shots-${process.pid}`)
const DSF = 2
const PRIMARY = "00000000-0000-0000-0000-000000000001"
// Elena Vasquez: a demo client whose profile lists no equipment.
const CLIENT = "6be826d2-10ac-4d90-b1c0-a9d24eb97080"
// "Elena — 4-Week Strength Block": an AI program. Its week 2 Tuesday holds "Single leg hip bridge", which the
// seeded edit history shows coming out of five programs already.
const PROGRAM = "6e3e609c-947a-4ddb-82fb-60e4741e8ebc"
const TAKEN_OUT = "Single leg hip bridge"
const DEFAULT_KIT = [
  "Barbell",
  "Dumbbell",
  "Kettlebell",
  "Cable Machine",
  "Resistance Band",
  "Pull-up Bar",
  "Bench",
  "Squat Rack",
  "Leg Press",
  "Lat Pulldown Machine",
  "Medicine Ball",
  "Weight Plate",
]
const BLOCK_REASON = "Taken out of several AI programs"

const phases = process.argv.slice(2)
const runs = (phase) => phases.length === 0 || phases.includes(phase)

const env = {}
for (const line of readFileSync(".env.local", "utf8").split("\n")) {
  const m = line.match(/^([A-Z0-9_]+)=(.*)$/)
  if (m) env[m[1]] = m[2].replace(/^["']|["']$/g, "")
}
const ref = new URL(env.NEXT_PUBLIC_SUPABASE_URL).host.split(".")[0]
if (ref !== DEV_REF) throw new Error(`DEV CLONE ONLY; refusing — env points at ${ref}`)
const supabase = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY)

const { data: owner } = await supabase
  .from("users")
  .select("id, email, first_name, last_name, role")
  .eq("email", "admin@darrenjpaul.com")
  .single()
if (owner?.role !== "admin") throw new Error("owner account not found")

const browser = await chromium.launch()
const token = await encode({
  secret: env.NEXTAUTH_SECRET,
  salt: "authjs.session-token",
  token: {
    id: owner.id,
    sub: owner.id,
    email: owner.email,
    name: `${owner.first_name} ${owner.last_name}`,
    role: owner.role,
  },
  maxAge: 24 * 60 * 60,
})
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 }, deviceScaleFactor: DSF })
await ctx.addCookies([
  { name: "authjs.session-token", value: token, url: APP, httpOnly: true, sameSite: "Lax" },
  { name: "djp_business", value: PRIMARY, url: APP, sameSite: "Lax" },
])
const page = await ctx.newPage()
mkdirSync(WORK, { recursive: true })
mkdirSync(OUT, { recursive: true })

async function markerOn(locator, caption, { place = "left" } = {}) {
  const n = await locator.count()
  if (n === 0) {
    console.warn(`  !! MARKER TARGET NOT FOUND — caption mispositioned: "${caption}"`)
    return { x: 120, y: 120, caption }
  }
  if (n > 1) console.warn(`  !! MARKER TARGET MATCHED ${n} ELEMENTS, using the first: "${caption}"`)
  const box = await locator.first().boundingBox()
  if (!box) {
    console.warn(`  !! MARKER TARGET NOT VISIBLE — caption mispositioned: "${caption}"`)
    return { x: 120, y: 120, caption }
  }
  const x = place === "right" ? box.x + box.width + 22 : place === "below" ? box.x + box.width / 2 : box.x - 22
  const y = place === "below" ? box.y + box.height + 18 : box.y + box.height / 2
  return { x: Math.round(Math.max(x, 20) * DSF), y: Math.round(y * DSF), caption }
}

async function open(route) {
  await page.goto(`${APP}${route}`, { waitUntil: "domcontentloaded", timeout: 240_000 })
  await page.waitForLoadState("networkidle", { timeout: 60_000 }).catch(() => {})
  await page.waitForTimeout(2500)
  const at = new URL(page.url()).pathname
  if (at !== route) throw new Error(`expected ${route}, landed on ${at} (session refused?)`)
  await page.addStyleTag({
    content: "nextjs-portal { display: none !important; } html { scroll-behavior: auto !important; }",
  })
}

// A button clicked before hydration does nothing: retry until the effect shows.
async function clickUntil(target, effect, what) {
  for (let i = 0; i < 12; i++) {
    await target.click()
    if (await effect().catch(() => false)) return
    await page.waitForTimeout(1000)
  }
  throw new Error(`${what}: the click never took effect`)
}

async function shoot(name, opts) {
  await page.mouse.move(4, 4)
  await page.waitForTimeout(500)
  const raw = path.join(WORK, `raw-${name}`)
  await page.screenshot({ path: raw })
  const r = await annotate(raw, path.join(WORK, name), opts)
  console.log(`  ${name}  ${r.width}x${r.height}`)
}

async function api(method, route, data) {
  const res = await ctx.request.fetch(`${APP}${route}`, { method, data })
  if (!res.ok()) throw new Error(`${method} ${route} answered ${res.status()}: ${(await res.text()).slice(0, 200)}`)
  return res.json()
}

/** Sets the owner's default equipment through the real route, keeping the rest of the policy. */
async function setDefaultEquipment(list) {
  const { policy } = await api("GET", "/api/admin/ai-policy")
  await api("PUT", "/api/admin/ai-policy", {
    disallowed_techniques: policy?.disallowed_techniques ?? [],
    preferred_techniques: policy?.preferred_techniques ?? [],
    technique_progression_enabled: policy?.technique_progression_enabled ?? true,
    programming_notes: policy?.programming_notes ?? "",
    default_equipment: list,
  })
}

async function openGenerateDialogFor(clientId) {
  await open("/admin/programs")
  const dialog = page.getByRole("dialog")
  await clickUntil(page.getByRole("button", { name: "AI Generate" }).first(), () => dialog.isVisible(), "AI Generate")
  await dialog.locator("#ai-client").selectOption(clientId)
  const notice = dialog.getByText("This client's profile lists no equipment", { exact: false })
  await notice.waitFor({ timeout: 45_000 })
  await page.waitForTimeout(800)
  return { dialog, notice }
}

try {
  if (runs("dialogs")) {
    console.log("dialogs")
    await setDefaultEquipment([])

    let { notice } = await openGenerateDialogFor(CLIENT)
    await shoot("01-no-equipment-no-default.png", {
      title: "A client with no equipment listed: the coach is now told before generating",
      subtitle: "AI Generate, client Elena Vasquez. Her profile lists no equipment and no default list is set yet.",
      markers: [
        await markerOn(
          notice,
          "New notice. Before, this was silent: the AI built a bodyweight-only program and nothing on screen said why.",
        ),
      ],
    })

    await open("/admin/settings/ai-policy")
    const section = page.locator("section", { has: page.getByRole("heading", { name: "Default Equipment" }) })
    await section.evaluate((el) => el.scrollIntoView({ block: "center" }))
    const counter = section.getByText(/of 31 selected/)
    await clickUntil(
      section.getByText(DEFAULT_KIT[0], { exact: true }),
      async () => (await counter.textContent())?.startsWith("1 of"),
      "first equipment tick",
    )
    for (const label of DEFAULT_KIT.slice(1)) await section.getByText(label, { exact: true }).click()
    await page.getByRole("button", { name: "Save Policy" }).click()
    await page.getByText("AI policy updated", { exact: false }).waitFor({ timeout: 30_000 })
    await section.evaluate((el) => el.scrollIntoView({ block: "center" }))
    await shoot("02-default-equipment-field.png", {
      title: "New field: the equipment to assume when a client lists none",
      subtitle:
        "Settings > AI Program Policy. Filled in once; it applies to every client whose profile lists no equipment.",
      markers: [
        await markerOn(
          section.getByRole("heading", { name: "Default Equipment" }),
          '"Default Equipment": tick what your gym has.',
        ),
        await markerOn(counter, `${DEFAULT_KIT.length} items ticked and saved with "Save Policy".`),
      ],
    })
    ;({ notice } = await openGenerateDialogFor(CLIENT))
    await shoot("03-no-equipment-uses-default.png", {
      title: "The same client, now that a default list is set",
      subtitle: "AI Generate, client Elena Vasquez. The AI uses the coach's default equipment for her.",
      markers: [
        await markerOn(
          notice,
          `The notice now says the AI will use the default equipment (${DEFAULT_KIT.length} items).`,
        ),
      ],
    })
  }

  if (runs("edits")) {
    console.log("edits")
    const { data: pick } = await supabase
      .from("program_exercises")
      .select("id, sets, reps")
      .eq("program_id", PROGRAM)
      .eq("week_number", 1)
      .eq("day_of_week", 1)
      .not("slot_role", "is", null)
      .order("order_index")
      .limit(1)
      .single()
    await api("PATCH", `/api/admin/programs/${PROGRAM}/exercises/${pick.id}`, { sets: (pick.sets ?? 3) + 1, reps: "6" })
    await supabase.from("program_exercises").update({ sets: pick.sets, reps: pick.reps }).eq("id", pick.id)

    const { data: friday } = await supabase
      .from("program_exercises")
      .select("*")
      .eq("program_id", PROGRAM)
      .eq("week_number", 4)
      .eq("day_of_week", 5)
    await api("POST", `/api/admin/programs/${PROGRAM}/clear-day`, { weekNumber: 4, dayOfWeek: 5 })
    const { error: restoreDay } = await supabase.from("program_exercises").insert(friday)
    if (restoreDay) throw new Error(`could not put week 4 Friday back: ${restoreDay.message}`)
    console.log(`  logged a rep change and a cleared day (${friday.length} rows, put back)`)
  }

  if (runs("builder")) {
    console.log("builder")

    const { data: bridge } = await supabase
      .from("program_exercises")
      .select("*, exercises!inner(name)")
      .eq("program_id", PROGRAM)
      .eq("week_number", 2)
      .eq("exercises.name", TAKEN_OUT)
      .not("slot_role", "is", null)
      .limit(1)
      .single()
    const { exercises: _joined, ...bridgeRow } = bridge

    await open(`/admin/programs/${PROGRAM}`)
    const card = page.locator("div.group", { hasText: TAKEN_OUT }).first()
    await clickUntil(page.getByRole("button", { name: "Week 2", exact: true }), () => card.isVisible(), "Week 2")
    await card.scrollIntoViewIfNeeded()
    await card.hover()
    const confirm = page.getByRole("dialog").getByRole("button", { name: "Remove", exact: true })
    await clickUntil(card.locator('button[title="Remove"]'), () => confirm.isVisible(), "Remove")
    await confirm.click()
    const toast = page.locator("[data-sonner-toast]", { hasText: "out of" })
    await toast.waitFor({ timeout: 30_000 })
    // The toast stays for 12 s. Wait for the page to drop the card first, or the shot shows a "removed" exercise
    // still sitting in its day.
    await card
      .waitFor({ state: "detached", timeout: 8_000 })
      .catch(() => console.warn("  !! the removed card is still on screen"))
    await page.waitForTimeout(400)
    await shoot("04-block-offer-in-the-builder.png", {
      title: "Take an exercise out of three or more programs and the app offers to block it",
      subtitle: `Program builder, "Elena — 4-Week Strength Block", week 2. "${TAKEN_OUT}" was just removed.`,
      markers: [
        await markerOn(toast, "The message counts how many programs you have taken this exercise out of."),
        await markerOn(
          toast.getByRole("button", { name: "Block" }),
          '"Block": one click and the AI never picks it again.',
          {
            place: "below",
          },
        ),
      ],
    })
    const { error: restoreRow } = await supabase.from("program_exercises").insert(bridgeRow)
    if (restoreRow) throw new Error(`could not put "${TAKEN_OUT}" back: ${restoreRow.message}`)
    console.log(`  "${TAKEN_OUT}" put back`)
  }

  if (runs("card")) {
    console.log("card")
    await open("/admin/settings/ai-policy")
    const heading = page.getByRole("heading", { name: "Learned from your edits" })
    const scrollTo = (locator, offset) =>
      locator.evaluate((el, y) => window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY - y), offset)
    await scrollTo(heading, 90)
    const lessons = page.getByText("What the AI has learned", { exact: true })
    const firstBlock = page.getByRole("button", { name: "Block", exact: true }).first()
    await shoot("05-what-the-ai-has-learned.png", {
      title: "What the AI has learned from the coach's edits, in plain words",
      subtitle: 'Settings > AI Program Policy > "Learned from your edits". Built from the last 180 days of changes.',
      markers: [
        await markerOn(
          lessons,
          "The lessons the AI applies to the next program: what it avoids, what it picks first, what it uses less.",
        ),
        await markerOn(firstBlock, '"Block" on an exercise taken out of 3 or more programs rules it out completely.', {
          place: "right",
        }),
        await markerOn(
          page.getByText("AI picks you took out", { exact: true }),
          "The running totals behind the lessons.",
        ),
      ],
    })

    const used = page.getByText("Used in your latest programs", { exact: true })
    await scrollTo(used, 110)
    const latest = page.getByText("Your latest changes", { exact: true })
    await shoot("06-used-and-latest-changes.png", {
      title: "A record of what each new program did with the lessons, and every change the coach makes",
      subtitle: "The same card, lower down. Set and rep changes and cleared days are now recorded too.",
      markers: [
        await markerOn(used, "Each program the AI builds records how many lessons it had and how many it followed."),
        await markerOn(latest, 'The change log. New: "Changed" (sets, reps) and "Cleared day" lines.'),
        await markerOn(
          page.getByText("Cleared day", { exact: true }).first(),
          "A cleared day is one line, with how many AI picks went with it.",
        ),
        await markerOn(
          page.getByText("Changed", { exact: true }).first(),
          "A set or rep change shows the before and after.",
        ),
      ],
    })

    await scrollTo(heading, 90)
    // ONE click, never clickUntil: once a block lands its button is replaced by "Blocked", so "the first Block
    // button" becomes the NEXT exercise's and a retry blocks that one too. The page has been idle for seconds by
    // now, so the button is hydrated.
    const blockedToast = page.locator("[data-sonner-toast]", { hasText: "blocked" }).first()
    const offers = page.getByText("out of 3 or more programs", { exact: false })
    const blockedName = "Banded shoulder rotation"
    // The row that carries a Block button: the same name also appears in the lessons sentence above.
    const offerRow = page
      .locator("li", { hasText: blockedName })
      .filter({ has: page.getByRole("button", { name: "Block" }) })
    await firstBlock.click()
    await blockedToast.waitFor({ timeout: 30_000 })
    // The page reloads its data after a block, and the exercise leaves the offer list.
    await offerRow
      .waitFor({ state: "detached", timeout: 15_000 })
      .catch(() => console.warn("  !! the blocked row is still listed"))
    await page.waitForTimeout(600)
    await shoot("07-blocked-in-one-click.png", {
      title: 'One click on "Block"',
      subtitle: "The exercise joins the Blocked list. The AI will not pick it for any client.",
      markers: [
        await markerOn(blockedToast, "Confirmation."),
        await markerOn(
          offers,
          `"${blockedName}" has left this list. It is now under "Blocked exercises", higher on the page.`,
        ),
      ],
    })
  }
} finally {
  // Leave the dev clone as it was found: no block made by this script survives it.
  const { data: removed } = await supabase
    .from("exercise_blocks")
    .delete()
    .eq("coach_id", owner.id)
    .eq("reason", BLOCK_REASON)
    .select("id")
  if (removed?.length) console.log(`  removed ${removed.length} block(s) made for the shot`)
  await browser.close()
  cpSync(WORK, OUT, { recursive: true, filter: (src) => !path.basename(src).startsWith("raw-") })
  rmSync(WORK, { recursive: true, force: true })
}
console.log(`done: ${OUT}`)
