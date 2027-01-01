// @vitest-environment jsdom
// The Study page with its cards and the page of one body area, on one made-up library. Only the session and the data
// layer are faked: the permission check and the rules are the real ones.
import { describe, it, expect, vi, beforeEach } from "vitest"
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import { ADMIN, BIZ, CLIENT, STAFF_NO_STUDY, STAFF_STUDY } from "@/__tests__/helpers/study-route"

class NotFoundError extends Error {}
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`redirect ${to}`)
  },
  notFound: () => {
    throw new NotFoundError("NEXT_NOT_FOUND")
  },
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}))
vi.mock("@/lib/auth", () => ({ auth: vi.fn() }))
vi.mock("@/lib/supabase", () => ({ createServiceRoleClient: () => "the client" }))
vi.mock("@/lib/tenancy/resolve", () => ({ resolveAdminTenant: vi.fn() }))
const OWN_AREA = vi.hoisted(() => ({ code: "own-0a1b2c3d", label: "Calf and shin" }) as const)
vi.mock("@/lib/db/study-areas", async () => {
  const { STUDY_BODY_AREAS } = await import("@/lib/study/body-areas")
  return { listStudyAreas: async () => [...STUDY_BODY_AREAS, OWN_AREA] }
})
vi.mock("@/lib/db/study-chunks", () => ({ listStudyPassageAreas: vi.fn() }))
vi.mock("@/lib/db/study-courses", () => ({ listStudyCourses: vi.fn() }))
vi.mock("@/lib/db/study-files", () => ({ listStudyFileSummaries: vi.fn() }))
vi.mock("@/lib/db/study-folders", () => ({ listStudyFolders: vi.fn() }))
vi.mock("@/lib/db/study-modules", () => ({ listStudyModuleSummaries: vi.fn() }))
vi.mock("@/lib/db/study-outputs", () => ({ listStudyTopicPages: vi.fn() }))
vi.mock("@/lib/db/study-questions", () => ({ listStudyGaps: vi.fn() }))
vi.mock("@/lib/db/study-topics", () => ({ listStudyTopics: vi.fn() }))

import { auth } from "@/lib/auth"
import { resolveAdminTenant } from "@/lib/tenancy/resolve"
import { listStudyPassageAreas } from "@/lib/db/study-chunks"
import { listStudyCourses } from "@/lib/db/study-courses"
import { listStudyFileSummaries } from "@/lib/db/study-files"
import { listStudyFolders } from "@/lib/db/study-folders"
import { listStudyModuleSummaries } from "@/lib/db/study-modules"
import { listStudyTopicPages } from "@/lib/db/study-outputs"
import { listStudyGaps } from "@/lib/db/study-questions"
import { listStudyTopics } from "@/lib/db/study-topics"
import { canAccessPath } from "@/lib/permissions/registry"
import StudyPage from "@/app/(admin)/admin/study/page"
import AreaPage, { generateMetadata } from "@/app/(admin)/admin/study/areas/[area]/page"

const READERS = {
  courses: listStudyCourses,
  modules: listStudyModuleSummaries,
  files: listStudyFileSummaries,
  passages: listStudyPassageAreas,
  topics: listStudyTopics,
  pages: listStudyTopicPages,
  gaps: listStudyGaps,
  folders: listStudyFolders,
}
type Library = Record<keyof typeof READERS, object[]>
const NOTHING: Library = {
  courses: [],
  modules: [],
  files: [],
  passages: [],
  topics: [],
  pages: [],
  gaps: [],
  folders: [],
}

const course = (id: string, title: string, over: object = {}) => ({
  ...{ id, title, source: null, body_areas: [], updated_at: "2026-12-18T10:00:00+00:00" },
  ...over,
})
const file = (id: string, course_id: string, module_id: string | null = null, status = "ready") => ({
  ...{ id, course_id, module_id, status, processed_at: "2026-12-18T09:00:00+00:00" },
  ...{ original_name: `${id}.pdf`, size_bytes: 3, source_url: null },
})
const read = (file_id: string, n: number, ...body_areas: string[]) =>
  Array.from({ length: n }, (_, i) => ({ id: `${file_id}-${body_areas}-${i}`, file_id, body_areas }))
const topic = (id: string, title: string, body_area: string | null, status = "kept") => ({
  ...{ id, title, body_area, status, course_ids: ["big"] },
})
const gap = (id: string, question: string, gap_status = "open", times_asked = 1) => ({
  ...{ id, question, gap_status, times_asked },
  ...{ created_at: "2026-12-17T10:00:00+00:00", last_asked_at: "2026-12-18T10:00:00+00:00" },
})

const MINE: Library = {
  courses: [
    course("tagged", "Throwing", { body_areas: ["knee"] }),
    course("big", "Legs", { source: "A mentor" }),
    course("new", "Not read"),
  ],
  modules: [
    { id: "w1", course_id: "big", title: "Week 1" },
    { id: "w2", course_id: "big", title: "Week 2" },
  ],
  files: [file("f1", "big", "w1"), file("f2", "big", "w2"), file("f3", "tagged"), file("f4", "new", null, "uploaded")],
  // The 2 passages about an elbow are enough for Week 2 and not for its course.
  passages: [...read("f1", 28, "knee"), ...read("f1", 4, "ankle"), ...read("f2", 2, "elbow"), ...read("f3", 9, "neck")],
  topics: [
    topic("t1", "Runner's knee", "knee"),
    topic("t2", "Jumper's knee", "knee", "suggested"),
    topic("t3", "Removed", "knee", "dismissed"),
    topic("t4", "Sleep", null),
  ],
  pages: [
    { topic_id: "t1", status: "failed", content: null },
    // Written the day before its files were read.
    {
      ...{ topic_id: "t4", status: "ready" },
      content: { covered: true, courses: [], sections: { differ: [] }, read_at: "2026-12-17T09:00:00+00:00" },
    },
  ],
  gaps: [
    gap("g1", "Is the knee stable?", "open", 3),
    gap("g2", "Does the knee swell?", "drafted"),
    gap("g3", "Is the knee warm?", "dismissed"),
    gap("g4", "Can he kneel on a sore knee or hip?"),
    gap("g5", "How long does a calf strain take?", "drafted"),
    gap("g6", "How much sleep is enough?"),
  ],
  folders: [],
}
/** What any other business has. */
const THEIRS: Library = {
  ...NOTHING,
  courses: [course("x", "Theirs", { body_areas: ["knee"] })],
  topics: [topic("x", "Theirs too", "knee")],
  gaps: [gap("x", "Is their knee fine?")],
}

/** Every reader answers by the business it is asked for. */
function fill(mine: Partial<Library>) {
  for (const [name, reader] of Object.entries(READERS) as [keyof Library, unknown][]) {
    vi.mocked(reader as (...a: unknown[]) => Promise<unknown>).mockImplementation(
      async (...args) => (args.includes(BIZ) ? { ...NOTHING, ...mine } : THEIRS)[name],
    )
  }
}
const answer = (mock: unknown, value: unknown) => vi.mocked(mock as () => Promise<unknown>).mockResolvedValue(value)

const openStudy = async () => render(await StudyPage())
const openArea = async (area: string) => render(await AreaPage({ params: Promise.resolve({ area }) }))

const ASK = "/admin/study/ask"
const SLUGS = ["knee", "ankle", "hamstring", "hip", "back", "shoulder", "elbow", "neck", OWN_AREA.code, "general"]
const cards = () =>
  within(screen.getByRole("region", { name: "Start from a body area" }))
    .getAllByRole("link")
    .map((a) => ({ href: a.getAttribute("href"), words: [...a.children].map((c) => c.textContent) }))
const card = (slug: string) => cards().find((c) => c.href === `/admin/study/areas/${slug}`)!.words

const part = (name: RegExp) => screen.getByRole("region", { name })
const PARTS = { courses: /^Courses/, modules: /^Modules/, topics: /^Topics/, gaps: /^Questions your courses don't/ }
/** The rows of one part, without its header. None when it has no table. */
const rows = (name: RegExp) => {
  const region = screen.queryByRole("region", { name })
  return region ? within(region).queryAllByRole("row").slice(1) : []
}

beforeEach(() => {
  vi.resetAllMocks()
  answer(auth, ADMIN)
  answer(resolveAdminTenant, { businessId: BIZ, choices: [], isOperator: false })
  fill(MINE)
})

describe("the cards on the Study page", () => {
  it("are the eight, then his own and then General, each with what is there", async () => {
    await openStudy()
    expect(cards().map((c) => c.href)).toEqual(SLUGS.map((s) => `/admin/study/areas/${s}`))
    expect(card("knee")).toEqual(["Knee", "2 courses · 2 topics", "2 questions to study"])
    expect(card("ankle")).toEqual(["Ankle and foot", "1 course"])
    expect(card("hip")).toEqual(["Hip and groin", "1 question to study"])
    expect(card("neck")).toEqual(["Neck and upper back", "1 course"])
    expect(card("general")).toEqual(["General", "1 course · 1 topic", "1 question to study"])
    expect(card("shoulder")).toEqual(["Shoulder", "Nothing yet"])
    expect(card(OWN_AREA.code)).toEqual(["Calf and shin", "1 post started"])
  })

  it("never say Nothing yet when the page behind them has something", async () => {
    await openStudy()
    expect(card("elbow")).toEqual(["Elbow, wrist and hand", "1 module"])
    cleanup()
    fill({ ...MINE, courses: [], topics: [] })
    await openStudy()
    expect(card("ankle")).toEqual(["Ankle and foot", "1 post started"])
  })

  it.each([
    ["with nothing in it", {}],
    ["with only what was removed", { topics: [MINE.topics[2]], gaps: [MINE.gaps[2]] }],
  ])("are not there in a library %s: the page is as it was", async (_name, library) => {
    fill(library)
    await openStudy()
    expect(screen.queryByText("Start from a body area")).toBeNull()
    expect(screen.queryByText("All courses")).toBeNull()
    expect(
      screen.getByText("No courses yet. Add your first course below. Study reads its files once they are uploaded."),
    ).toBeTruthy()
    expect(screen.getByRole("heading", { name: "Add a course" })).toBeTruthy()
    // Final review: a Loom is not read on upload. It waits for its transcript, and the form says so.
    expect(
      screen.getByText(/Study starts reading each file once it is uploaded\. A Loom waits for its transcript\./),
    ).toBeTruthy()
  })

  it("are there when there is only a question", async () => {
    fill({ gaps: [MINE.gaps[0]] })
    await openStudy()
    expect(card("knee")).toEqual(["Knee", "1 question to study"])
  })

  it("has a number that is the length of the list behind it, for every area", async () => {
    await openStudy()
    const said = Object.fromEntries(SLUGS.map((s) => [s, card(s).join(" · ")]))
    expect(screen.getByRole("link", { name: "Gaps, 3 to study" })).toBeTruthy()
    cleanup()
    const number = (slug: string, word: string) => Number(said[slug].match(new RegExp(`(\\d+) ${word}`))?.[1] ?? 0)
    for (const slug of SLUGS) {
      await openArea(slug)
      const toStudy = rows(PARTS.gaps).filter((r) => within(r).queryAllByText("To study").length > 0)
      expect([slug, rows(PARTS.courses).length, rows(PARTS.topics).length, toStudy.length]).toEqual([
        slug,
        number(slug, "course"),
        number(slug, "topic"),
        number(slug, "questions? to study"),
      ])
      cleanup()
    }
  })
})

describe("the search box on the Study page", () => {
  it("is right under the switch, above the cards", async () => {
    await openStudy()
    const box = screen.getByRole("search")
    expect(within(box).getByLabelText("Search your courses")).toBeTruthy()
    expect(box.previousElementSibling!.contains(screen.getByRole("navigation", { name: "Study" }))).toBe(true)
    expect(box.nextElementSibling).toBe(screen.getByRole("region", { name: "Start from a body area" }))
  })

  it("is only there when at least one file has been read", async () => {
    const unread = ["uploading", "uploaded", "processing", "unreadable", "failed"].map((s) => file(s, "big", null, s))
    fill({ ...MINE, files: unread })
    await openStudy()
    expect(screen.queryByRole("search")).toBeNull()
    cleanup()
    fill({ ...MINE, files: [...unread, MINE.files[0]] })
    await openStudy()
    expect(screen.getByRole("search")).toBeTruthy()
  })
})

// H1: the upload box is last on the page, two screens down on a phone with his seven courses above it.
describe("the Add a course button on the Study page", () => {
  it("is at the top, beside the page's name, and jumps to the upload box on the same page", async () => {
    await openStudy()
    const add = screen.getByRole("link", { name: "Add a course" })
    expect(add.getAttribute("href")).toBe("#add-a-course")
    // A plain anchor: a Next link to a place on the page lands at the top instead (a-loading-page-eats-the-hash-jump).
    expect(add.closest("header, div")!.contains(screen.getByRole("heading", { level: 1, name: "Study" }))).toBe(true)
    expect(add.compareDocumentPosition(screen.getByRole("navigation", { name: "Study" }))).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    )
    expect(document.getElementById("add-a-course")!.textContent).toContain("Drop a course folder or files here")
  })

  it("and the box knows which files he has, and in which course", async () => {
    await openStudy()
    const files = ["f2.pdf", "f9.pdf"].map((name) => new File(["abc"], name))
    fireEvent.change(screen.getByLabelText("Files to add"), { target: { files } })
    expect((await screen.findByText(/^You already have this/)).parentElement!.textContent).toBe(
      `f2.pdfYou already have this in "Legs".`,
    )
  })
})

describe("the courses table", () => {
  it("says the same areas as the cards, General last", async () => {
    await openStudy()
    const areas = (title: string) => {
      const row = within(screen.getByRole("table")).getByRole("link", { name: title }).closest("tr")!
      return [...row.children[1].querySelectorAll("[data-slot=data-table-badge]")].map((b) => b.textContent)
    }
    expect(areas("Legs")).toEqual(["Knee", "Ankle and foot"])
    expect(areas("Throwing")).toEqual(["Knee", "Neck and upper back"])
    expect(areas("Not read")).toEqual(["General"])
    expect(screen.getByRole("heading", { name: "All courses" })).toBeTruthy()
  })
})

describe("folders on the Study page", () => {
  const FOLDERS = [
    { id: "d1", title: "Empty one" },
    { id: "d2", title: "Lower body" },
  ]
  /** The table from top to bottom: the line of a folder, or a course. */
  const lines = () =>
    within(screen.getByRole("table"))
      .getAllByRole("row")
      .slice(1)
      .map((row) => (within(row).queryByRole("rowheader") ?? row).textContent!)
  const organize = () => screen.queryByRole("link", { name: "Organize in folders" })

  it("have their courses under them, then what is in none. An empty one says so", async () => {
    const [throwing, legs, unread] = MINE.courses
    fill({ ...MINE, folders: FOLDERS, courses: [throwing, { ...legs, folder_id: "d2" }, unread] })
    await openStudy()
    expect(lines()).toEqual([
      "Empty one",
      "No courses in this folder yet.",
      "Lower body",
      expect.stringMatching(/^Legs/),
      "Not in a folder",
      expect.stringMatching(/^Throwing/),
      expect.stringMatching(/^Not read/),
    ])
    expect(organize()!.getAttribute("href")).toBe("/admin/study/organize")
  })

  it("leaves out Not in a folder when every course is in one", async () => {
    fill({ ...MINE, folders: FOLDERS, courses: MINE.courses.map((c) => ({ ...c, folder_id: "d2" })) })
    await openStudy()
    expect(lines()).not.toContain("Not in a folder")
  })

  it("without any the table is a plain list, with the way to make them from the second course on", async () => {
    await openStudy()
    expect(lines()).toHaveLength(3)
    expect(screen.queryByText("Not in a folder")).toBeNull()
    expect(organize()).toBeTruthy()
    cleanup()
    fill({ ...MINE, courses: [MINE.courses[0]] })
    await openStudy()
    expect(organize()).toBeNull()
  })
})

describe("the page of one area", () => {
  it.each([
    ["nobody signed in", null, "redirect /login"],
    ["a client", CLIENT, "redirect /client/dashboard"],
    ["staff without the study permission", STAFF_NO_STUDY, "redirect /admin/no-access?from=study"],
  ])("sends %s away before anything is read", async (_who, session, where) => {
    answer(auth, session)
    await expect(openArea("knee")).rejects.toThrow(where)
    for (const reader of [resolveAdminTenant, ...Object.values(READERS)]) expect(reader).not.toHaveBeenCalled()
  })

  it("lets staff with the study permission in, through the door in front of it too", async () => {
    answer(auth, STAFF_STUDY)
    await openArea("knee")
    expect(screen.getByRole("heading", { level: 1, name: "Knee" })).toBeTruthy()
    expect(canAccessPath(STAFF_STUDY.user as never, "/admin/study/areas/knee")).toBe(true)
    expect(canAccessPath(STAFF_NO_STUDY.user as never, "/admin/study/areas/knee")).toBe(false)
  })

  it.each(["elbows", "Knee", "null", "", "toString"])("knows no area %j, and reads nothing for it", async (area) => {
    await expect(openArea(area)).rejects.toThrow(NotFoundError)
    for (const reader of Object.values(READERS)) expect(reader).not.toHaveBeenCalled()
  })

  it("asks for the rows of this business only, as the Study page does", async () => {
    await openStudy()
    await openArea("knee")
    expect(document.body.textContent).not.toMatch(/Theirs|their knee/)
    for (const reader of Object.values(READERS)) {
      const calls = vi.mocked(reader).mock.calls as unknown[][]
      expect(calls.length).toBeGreaterThan(0)
      for (const args of calls) expect(args.filter((a) => a !== "the client")).toEqual([BIZ])
    }
  })

  it("has the area's name in its title", async () => {
    const title = async (area: string) => (await generateMetadata({ params: Promise.resolve({ area }) })).title
    expect(await title("knee")).toBe("Knee | Study | Admin | DJP Athlete")
    expect(await title("general")).toBe("General | Study | Admin | DJP Athlete")
    expect(await title("nope")).toBe("Study | Admin | DJP Athlete")
  })

  it("lists the courses, the most about it first, with who they are from, how much and the status", async () => {
    await openArea("knee")
    expect(screen.getByRole("link", { name: "Study" }).getAttribute("href")).toBe("/admin/study")
    expect(screen.getByRole("region", { name: "Courses 2" })).toBeTruthy()
    const [first, second] = rows(PARTS.courses)
    expect(within(first).getByRole("link", { name: "Legs" }).getAttribute("href")).toBe("/admin/study/courses/big")
    for (const words of ["A mentor", "Most of it", "Ready"]) expect(first.textContent).toContain(words)
    for (const words of ["Throwing", "Tagged by you"]) expect(second.textContent).toContain(words)
  })

  it("links each module to its place on the course's page", async () => {
    await openArea("elbow")
    const [row, ...others] = rows(PARTS.modules)
    expect(others).toEqual([])
    expect(within(row).getByRole("link", { name: "Week 2" }).getAttribute("href")).toBe(
      "/admin/study/courses/big#module-w2",
    )
    for (const words of ["Legs", "Most of it"]) expect(row.textContent).toContain(words)
    // The course itself is not about elbows.
    expect(rows(PARTS.courses)).toEqual([])
  })

  it("lists the topics with the badges of the Topics page, and never a removed one", async () => {
    await openArea("knee")
    expect(rows(PARTS.topics).map((r) => r.textContent)).toEqual([
      "Runner's kneeKeptCould not be written",
      "Jumper's kneeSuggested",
    ])
    expect(screen.getByRole("link", { name: "Runner's knee" }).getAttribute("href")).toBe("/admin/study/topics/t1")
  })

  it("says when a topic's page is older than the files", async () => {
    await openArea("general")
    expect(rows(PARTS.topics).map((r) => r.textContent)).toEqual(["SleepKeptPage readyOut of date"])
  })

  it("lists the questions to study and the ones with a post started, and says how many are to study", async () => {
    await openArea("knee")
    expect(part(PARTS.gaps).querySelector("h2")!.textContent).toContain("2 to study")
    const [first, second, third, ...others] = rows(PARTS.gaps)
    expect(others).toEqual([])
    for (const words of ["Is the knee stable?", "Asked 3 times", "To study"]) expect(first.textContent).toContain(words)
    for (const words of ["Does the knee swell?", "Asked once", "Post started"])
      expect(second.textContent).toContain(words)
    expect(third.textContent).toContain("sore knee or hip")
    expect(screen.queryByText("Is the knee warm?")).toBeNull()
    expect(within(part(PARTS.gaps)).getByRole("link").textContent).toBe("Open the gap list")
    expect(screen.getByRole("link", { name: "Open the gap list" }).getAttribute("href")).toBe("/admin/study/gaps")
    expect(screen.queryByRole("button")).toBeNull()
  })

  it.each<[keyof typeof PARTS, Partial<Library>, string, string, string]>([
    [
      "courses",
      { courses: [course("big", "Legs")], passages: read("f1", 5, "hip") },
      "No course is about this area yet.",
      "Add a course",
      "/admin/study#add-a-course",
    ],
    ["modules", { files: MINE.files.map((f) => ({ ...f, module_id: null })) }, "No module is", "Ask a question", ASK],
    ["topics", { topics: [] }, "No topics for this area yet.", "Suggest topics", "/admin/study/topics"],
    ["gaps", { gaps: [] }, "No questions about this area yet.", "Ask a question", ASK],
  ])("says what to do next when there are no %s", async (empty, over, says, link, href) => {
    fill({ ...MINE, ...over })
    await openArea("knee")
    const own = part(PARTS[empty])
    expect(within(own).queryByRole("table")).toBeNull()
    expect(own.textContent).toContain(says)
    expect(within(own).getByRole("link", { name: link }).getAttribute("href")).toBe(href)
    expect(within(part(PARTS[empty === "topics" ? "gaps" : "topics"])).getByRole("table")).toBeTruthy()
  })

  it("has no part for modules when no course has any", async () => {
    fill({ ...MINE, modules: [] })
    await openArea("knee")
    expect(screen.queryByRole("region", { name: PARTS.modules })).toBeNull()
    expect(screen.getAllByRole("region")).toHaveLength(3)
  })

  it("says it once when there is nothing at all", async () => {
    await openArea("shoulder")
    expect(screen.queryAllByRole("region")).toEqual([])
    expect(screen.queryByRole("table")).toBeNull()
    expect(screen.getByText(/^There is nothing about this body area yet\./)).toBeTruthy()
    expect(screen.getByRole("link", { name: "Add a course" }).getAttribute("href")).toBe("/admin/study#add-a-course")
  })

  it("the link to add a course arrives there, with the loading page before it", async () => {
    const went: string[] = []
    Element.prototype.scrollIntoView = function () {
      went.push(this.id)
    }
    await openArea("shoulder")
    history.replaceState(null, "", screen.getByRole("link", { name: "Add a course" }).getAttribute("href"))
    cleanup()
    await openStudy()
    expect(went).toEqual(["add-a-course"])
  })
})
