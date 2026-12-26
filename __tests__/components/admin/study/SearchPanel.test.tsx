// @vitest-environment jsdom
// The search box of the Study page, and the search page it opens.
import { StrictMode } from "react"
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react"
import userEvent from "@testing-library/user-event"

const push = vi.fn()
vi.mock("next/navigation", () => ({ useRouter: () => ({ push }) }))

import { HomeSearch } from "@/components/admin/study/SearchBox"
import { SearchPanel } from "@/components/admin/study/SearchPanel"
import type { CourseResults, SearchAnswer, SearchResult } from "@/lib/study/search"
import { keepSearch, keptSearch } from "@/lib/study/search-handover"

const result = (id: string, over: Partial<SearchResult> = {}): SearchResult => ({
  ...{ id, label: `neck.pdf, page ${id}`, href: `/courses/c1/files/f1?page=${id}`, pictureUrl: null },
  words: [
    { text: "…a ", marked: false },
    { text: "Winging", marked: true },
    { text: " <b>blade</b>", marked: false },
  ],
  missing: [],
  ...over,
})
const course = (id: string, title: string, ...results: SearchResult[]): CourseResults => ({ id, title, results })
const FOUND = [
  course("c1", "Neck basics", result("4", { pictureUrl: "/pictures/4" }), result("9")),
  course("c2", "Throwing", result("7", { label: "talk.mp4, 3:24", href: "/courses/c2/files/f2?t=204" })),
]

let sent: { url: string; init: RequestInit }[]
/** Each search waits here until it is answered, the first one first. */
let waiting: ((res: Response | Error) => void)[]
const respond = async (res: Response | Error) => act(async () => waiting.shift()!(res))
const reply = (body: unknown, status = 200) => respond(new Response(JSON.stringify(body), { status }))
const answer = (courses: CourseResults[] = FOUND, unreadFiles = 0) =>
  reply({ courses, unreadFiles } satisfies SearchAnswer)
const wordsSent = () => sent.map(({ init }) => JSON.parse(String(init.body)))

const box = () => screen.getByLabelText("Search your courses") as HTMLInputElement
const button = (name: string | RegExp) => screen.getByRole("button", { name }) as HTMLButtonElement
const status = () => screen.getByRole("status").textContent
const link = (name: string) => screen.getByRole("link", { name })
/** As a press on it does, but nothing is opened: there is no page to open here. */
const open = (name: string) => {
  const stay = (e: Event) => e.preventDefault()
  document.addEventListener("click", stay, { capture: true, once: true })
  fireEvent.click(link(name))
}
const type = (words: string) => fireEvent.change(box(), { target: { value: words } })
const searchFor = (words: string) => {
  type(words)
  fireEvent.click(button("Search"))
}
/** Opens the search page as the Study page does. */
const arrive = (words = "winging", opened?: string) => {
  keepSearch({ words, opened })
  return render(<SearchPanel />)
}

// jsdom has no layout, so no scrolling either.
const scrolledTo = vi.fn()
Element.prototype.scrollIntoView = function () {
  scrolledTo(this)
}

beforeEach(() => {
  vi.clearAllMocks()
  sessionStorage.clear()
  sent = []
  waiting = []
  vi.stubGlobal("fetch", (url: string, init: RequestInit) => {
    sent.push({ url, init })
    return new Promise<Response>((resolve, reject) => {
      waiting.push((r) => (r instanceof Error ? reject(r) : resolve(r)))
    })
  })
})
afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe("the box on the Study page", () => {
  it.each([
    ["Enter", (words: string) => userEvent.type(box(), `${words}{Enter}`)],
    ["Search", async (words: string) => searchFor(words)],
  ])("with %s opens the search page with his words kept, and without them in the address", async (_how, press) => {
    render(<HomeSearch />)
    expect(box().placeholder).toBe("A word, a test, an exercise")
    await press("winging blade")
    expect(push.mock.calls).toEqual([["/admin/study/search"]])
    expect(keptSearch()).toEqual({ words: "winging blade" })
    expect(sent).toEqual([])
  })

  it("puts nothing in the address either when he presses Enter before the page is ready", () => {
    render(<HomeSearch />)
    type("winging blade")
    // What the browser itself would add to the address.
    expect([...new FormData(box().form!)]).toEqual([])
    // And what it would keep, to offer it again.
    expect(box().autocomplete).toBe("off")
    // Once the page is ready the browser does not open anything itself.
    expect(fireEvent.submit(box().form!)).toBe(false)
  })

  it("wants 2 letters, and takes no more than 200", async () => {
    render(<HomeSearch />)
    expect(button("Search").disabled).toBe(true)
    await userEvent.type(box(), " a {Enter}")
    fireEvent.submit(box().form!)
    expect(push).not.toHaveBeenCalled()
    expect(keptSearch()).toBeNull()
    await userEvent.type(box(), "b")
    expect(button("Search").disabled).toBe(false)
    expect(box().maxLength).toBe(200)
  })

  it("opens the search page with an empty box when the browser does not keep his words", () => {
    // Of an earlier search, which may not come back.
    keepSearch({ words: "neck", opened: "4" })
    vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
      throw new DOMException("no", "QuotaExceededError")
    })
    render(<HomeSearch />)
    searchFor("winging")
    expect(push.mock.calls).toEqual([["/admin/study/search"]])
    cleanup()
    render(<SearchPanel />)
    expect(box().value).toBe("")
    expect(sent).toEqual([])
  })
})

describe("the search page", () => {
  it("opened without words is the box, empty and with the focus in it, and nothing else", () => {
    const { container } = render(<SearchPanel />)
    expect(box().value).toBe("")
    expect(document.activeElement).toBe(box())
    expect(sent).toEqual([])
    expect(container.textContent).toBe("Search your courses Search")
  })

  it("searches for the words he came with, and says so while it does", async () => {
    arrive("winging blade")
    expect(box().value).toBe("winging blade")
    expect(sent.map(({ url, init }) => [url, init.method])).toEqual([["/api/admin/study/search", "POST"]])
    expect(wordsSent()).toEqual([{ words: "winging blade" }])
    expect(button("Search").disabled).toBe(true)
    expect(status()).toBe("Searching your courses")
    await answer()
    expect(button("Search").disabled).toBe(false)
    expect(status()).toBe("3 places in 2 courses")
  })

  it("shows each course with its results, in the order they came in", async () => {
    arrive()
    await answer()
    const blocks = screen.getAllByRole("region")
    expect(blocks.map((b) => within(b).getByRole("heading").textContent)).toEqual(["Neck basics", "Throwing"])
    expect(link("Neck basics").getAttribute("href")).toBe("/admin/study/courses/c1")
    const rows = within(blocks[0]).getAllByRole("listitem")
    expect(rows.map((row) => within(row).getByRole("link").textContent)).toEqual([
      "neck.pdf, page 4",
      "neck.pdf, page 9",
    ])
    expect(link("talk.mp4, 3:24").getAttribute("href")).toBe("/courses/c2/files/f2?t=204")
    expect(screen.queryByRole("link", { name: "Ask a question" })).toBeNull()
    // Only the first has a picture.
    expect(screen.getAllByRole("button", { name: /^Enlarge/ })).toHaveLength(1)
    expect(within(rows[0]).getByRole("button", { name: "Enlarge: neck.pdf, page 4" })).toBeTruthy()
  })

  it("marks his words, and shows what looks like a page's code as words", async () => {
    arrive()
    await answer([course("c1", "Neck basics", result("4"))])
    expect(screen.getByRole("listitem").textContent).toBe("neck.pdf, page 4…a Winging <b>blade</b>")
    expect([...document.querySelectorAll("mark")].map((m) => m.textContent)).toEqual(["Winging"])
    expect(document.querySelector("b")).toBeNull()
  })

  // S1: "zebra stripes" showed results with only "stripes" in them, and nothing said so.
  it("says under a result which of his words are not in it, and nothing under one that has them all", async () => {
    arrive("zebra stripes")
    await answer([course("c1", "Neck basics", result("4", { missing: ["zebra"] }), result("9"))])
    const [some, all] = screen.getAllByRole("listitem")
    expect(within(some).getByText("Doesn't mention: zebra")).toBeTruthy()
    expect(all.textContent).not.toContain("Doesn't mention")
  })

  it.each([
    [[course("c1", "Neck basics", result("4"))], "1 place in 1 course"],
    [[course("c1", "Neck basics", result("4"), result("9"))], "2 places in 1 course"],
  ])("counts one as one", async (courses, said) => {
    arrive()
    await answer(courses)
    expect(status()).toBe(said)
  })

  it.each([
    [0, null],
    [1, "1 of your files has not been read yet, so it was not searched."],
    [2, "2 of your files have not been read yet, so they were not searched."],
  ])("with %i files that were not read says: %s", async (files, said) => {
    for (const courses of [FOUND, []]) {
      arrive()
      await answer(courses, files)
      expect(screen.queryByText(/not been read/)?.textContent ?? null).toBe(said)
      cleanup()
    }
  })

  it("that found nothing says what he can do", async () => {
    arrive()
    await answer([])
    expect(status()).toBe(
      "Nothing in your courses matches this. Check the spelling, try another word, or ask it as a question.",
    )
    expect(link("Ask a question").getAttribute("href")).toBe("/admin/study/ask")
    expect(screen.queryByText(/place/)).toBeNull()
    expect(box().value).toBe("winging")
  })
})

describe("one search at a time", () => {
  it("two presses are one call, and so is a page that React starts twice", async () => {
    keepSearch({ words: "winging" })
    render(
      <StrictMode>
        <SearchPanel />
      </StrictMode>,
    )
    expect(sent).toHaveLength(1)
    // Enter, while the button is off.
    fireEvent.submit(box().form!)
    expect(sent).toHaveLength(1)
    await answer()
    // Two in one go, before the button can be off.
    act(() => {
      fireEvent.submit(box().form!)
      fireEvent.submit(box().form!)
    })
    expect(sent).toHaveLength(2)
  })

  it("a new one takes the place of the last, on the page and in the storage", async () => {
    arrive("winging", "4")
    await answer()
    searchFor("neck")
    expect(wordsSent()[1]).toEqual({ words: "neck" })
    expect(screen.queryByText("Neck basics")).toBeNull()
    expect(keptSearch()).toEqual({ words: "neck" })
    scrolledTo.mockClear()
    await answer()
    expect(scrolledTo).not.toHaveBeenCalled()
  })

  it("cannot be changed while it is on its way", async () => {
    arrive()
    await answer()
    expect(box().readOnly).toBe(false)
    box().focus()
    fireEvent.submit(box().form!)
    expect(box().readOnly).toBe(true)
    // Or a phone's keyboard would lie over the results.
    expect(document.activeElement).not.toBe(box())
  })
})

describe("a failure", () => {
  const EMPTY = "The AI balance is empty. Top it up, then press Try again."
  const NO_ANSWER = "No answer came back. Check your connection, then try again."
  it.each<[string, () => Promise<unknown>, string]>([
    ["a refusal", () => reply({ error: EMPTY }, 502), EMPTY],
    ["no connection", () => respond(new TypeError("Failed to fetch")), NO_ANSWER],
    ["an answer that broke off", () => respond(new Response(`{"cour`)), NO_ANSWER],
  ])("of %s is said, keeps his words, and can be tried again", async (_what, fail, said) => {
    arrive("winging", "9")
    await fail()
    expect(screen.getByRole("alert").textContent).toBe(said)
    expect(status()).toBe("")
    expect(box().value).toBe("winging")
    fireEvent.click(button("Try again"))
    expect(wordsSent()).toEqual([{ words: "winging" }, { words: "winging" }])
    expect(screen.queryByRole("alert")).toBeNull()
    await answer()
    expect(status()).toBe("3 places in 2 courses")
    // He still came back to this one.
    expect(document.activeElement).toBe(link("neck.pdf, page 9"))
  })

  it("is tried again with what is in the box by then", async () => {
    arrive("wingin")
    await reply({ error: EMPTY }, 502)
    type("w")
    expect(button("Try again").disabled).toBe(true)
    type("winging")
    fireEvent.click(button("Try again"))
    expect(wordsSent()[1]).toEqual({ words: "winging" })
  })
})

describe("coming back", () => {
  it("shows the same search again, at the result he opened", async () => {
    arrive()
    await answer()
    expect(scrolledTo).not.toHaveBeenCalled()
    open("talk.mp4, 3:24")
    expect(keptSearch()).toEqual({ words: "winging", opened: "7" })
    cleanup()
    render(<SearchPanel />)
    expect(wordsSent()).toEqual([{ words: "winging" }, { words: "winging" }])
    await answer()
    expect(scrolledTo).toHaveBeenCalledTimes(1)
    expect(document.activeElement).toBe(link("talk.mp4, 3:24"))
  })

  it("also when he opened it from its enlarged picture, which is not opening it by itself", async () => {
    arrive()
    await answer()
    fireEvent.click(button("Enlarge: neck.pdf, page 4"))
    expect(within(screen.getByRole("dialog")).getByText("…a Winging <b>blade</b>")).toBeTruthy()
    expect(keptSearch()).toEqual({ words: "winging" })
    open("Open the source")
    expect(keptSearch()).toEqual({ words: "winging", opened: "4" })
  })

  it("keeps the words that were searched for, not what he typed after that", async () => {
    arrive()
    await answer()
    type("something else")
    open("neck.pdf, page 9")
    expect(keptSearch()).toEqual({ words: "winging", opened: "9" })
  })

  it("starts at the top when that result is not there any more", async () => {
    arrive("winging", "gone")
    await answer()
    expect(scrolledTo).not.toHaveBeenCalled()
    expect(status()).toBe("3 places in 2 courses")
  })
})
