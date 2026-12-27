// @vitest-environment jsdom
import { startTransition, use, useState } from "react"
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react"

const refresh = vi.fn()
const router = { refresh }
vi.mock("next/navigation", () => ({ useRouter: () => router }))

import { AskPanel } from "@/components/admin/study/AskPanel"
import { costLabel, QUESTION_USD } from "@/lib/study/estimate"
import { STUDY_BODY_AREAS } from "@/lib/study/body-areas"
import type { QuestionView, RecentQuestion } from "@/lib/study/question-view"

const QUESTION = "How long do I hold the stretch?"
const NOT_COVERED = "Your courses don't cover this. Nothing was guessed."
const NOT_IN_PART = "Nothing in the part you chose covers this. Nothing was guessed."
const PART = "Part of this answer could not be checked, so it was left out."
const NOT_SAVED = "Your question could not be saved, so it is not in your recent questions."
const WAITING =
  "Reading your courses. This can take up to a minute. You can leave this page. The answer will be in your recent questions."
const COURSES = [
  { id: "c1", title: "Neck basics", read: true },
  { id: "c2", title: "Shoulder rehab", read: true },
  { id: "c3", title: "Hip course", read: false },
]
const point = (n: number, more = {}) => ({
  text: `Point ${n}.`,
  courses: ["Neck basics"],
  sources: [{ label: "neck.pdf, page 4", href: "/f1?page=4", pictureUrl: null }],
  ...more,
})
const answer = (over: Partial<QuestionView> = {}): QuestionView => ({
  question: QUESTION,
  askedOn: "19 Dec 2026",
  covered: true,
  filtered: false,
  askedOf: [],
  points: [point(1)],
  leftOut: 0,
  notChecked: 0,
  unreadFiles: 0,
  onGapList: false,
  ...over,
})
const notCovered = (over: Partial<QuestionView> = {}) => answer({ covered: false, points: [], ...over })
const before = (id: string, over: Partial<RecentQuestion> = {}): RecentQuestion => ({
  ...answer(),
  id,
  question: `Question ${id}`,
  timesAsked: 1,
  area: null,
  courseId: null,
  ...over,
})

type Sent = { question: string; body_areas: string[]; course_ids: string[] }
let sent: Sent[]
/** Each request waits here until it is answered, the first one first. */
let waiting: ((res: Response | Error) => void)[]
/** The small requests of "Look again", which only find out whether the server is there. They wait too. */
let looks: { init: RequestInit; answer: (res: Response | Error) => void }[]
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status })
const respond = async (res: Response | Error) => act(async () => waiting.shift()!(res))
const answerWith = (a: QuestionView, problem: string | null = null) => respond(reply({ answer: a, problem }))
const refuse = (error: string, status = 502) => respond(reply({ error }, status))
const NO_ANSWER = new TypeError("Failed to fetch")
const serverSays = async (res: Response | Error) => act(async () => looks.shift()!.answer(res))
const serverIsThere = () => serverSays(new Response(null, { status: 204 }))

const show = (recent: RecentQuestion[] = [], courses = COURSES) =>
  render(<AskPanel areas={[...STUDY_BODY_AREAS]} courses={courses} recent={recent} />)
const box = () => screen.getByLabelText("Ask your courses") as HTMLTextAreaElement
const area = () => screen.getByLabelText("Body area") as HTMLSelectElement
const course = () => screen.getByLabelText("Course") as HTMLSelectElement
const button = (name: string | RegExp) => screen.getByRole("button", { name }) as HTMLButtonElement
const type = (text: string) => fireEvent.change(box(), { target: { value: text } })
const said = () => document.body.textContent
/** The sentence about the gap list, with its link, is on the page when `there` is, and nowhere else. */
const onlyWhen = (there: boolean) => {
  expect(said()!.includes("It is on your gap list.")).toBe(there)
  const link = screen.queryByRole("link", { name: "gap list" })
  expect(link?.getAttribute("href")).toBe(there ? "/admin/study/gaps" : undefined)
}
const askFor = (text = QUESTION) => {
  type(text)
  fireEvent.click(button("Ask"))
}

// jsdom has no layout, so no scrolling either.
const scrolledTo = vi.fn()
Element.prototype.scrollIntoView = function () {
  scrolledTo(this)
}

beforeEach(() => {
  vi.clearAllMocks()
  refresh.mockReset()
  sent = []
  waiting = []
  looks = []
  vi.stubGlobal("fetch", (url: string, init: RequestInit) => {
    expect(url).toBe("/api/admin/study/ask")
    return new Promise<Response>((resolve, reject) => {
      const answer = (r: Response | Error) => (r instanceof Error ? reject(r) : resolve(r))
      if (init.method !== "POST") return looks.push({ init, answer })
      sent.push(JSON.parse(String(init.body)))
      waiting.push(answer)
    })
  })
})
afterEach(() => vi.unstubAllGlobals())

describe("the box", () => {
  it("sends the question to all courses and areas, or only to the ones chosen", async () => {
    show()
    expect([area().value, course().value]).toEqual(["", ""])
    askFor()
    expect(sent).toEqual([{ question: QUESTION, body_areas: [], course_ids: [] }])
    await answerWith(answer())
    fireEvent.change(area(), { target: { value: "neck" } })
    fireEvent.change(course(), { target: { value: "c2" } })
    askFor("Another one?")
    expect(sent[1]).toEqual({ question: "Another one?", body_areas: ["neck"], course_ids: ["c2"] })
  })

  it("says where answers come from, what one usually costs and the most it can", () => {
    show()
    expect(box().getAttribute("aria-describedby")).toBe("question-about")
    expect(document.getElementById("question-about")!.textContent).toBe(
      `The answer comes only from your courses. A question usually costs 1 to 3 cents, and ${costLabel(QUESTION_USD)} when there is a lot to read.`,
    )
  })

  // Each by itself: once one of them has sent the question, the old course is forgotten.
  it.each([
    ["Try again", () => fireEvent.click(button("Try again"))],
    ["Ask", () => fireEvent.click(button("Ask"))],
    ["Enter", () => fireEvent.keyDown(box(), { key: "Enter" })],
  ])("%s never sends a chosen course that is gone: it asks what the page shows", async (_how, press) => {
    const page = show()
    fireEvent.change(area(), { target: { value: "neck" } })
    fireEvent.change(course(), { target: { value: "c2" } })
    askFor()
    await refuse("A course you chose is not there any more.", 404)
    expect(course().value).toBe("c2")
    // The list came back without it.
    page.rerender(<AskPanel areas={[...STUDY_BODY_AREAS]} courses={COURSES.filter((c) => c.id !== "c2")} recent={[]} />)
    expect(course().value).toBe("")
    press()
    expect(sent.slice(1)).toEqual([{ question: QUESTION, body_areas: ["neck"], course_ids: [] }])
  })

  it("Enter asks; Shift+Enter, and an Enter that ends a word in another alphabet, do not", () => {
    show()
    type(QUESTION)
    // fireEvent answers false when the key's own work, here the new line, was stopped.
    expect(fireEvent.keyDown(box(), { key: "Enter", shiftKey: true })).toBe(true)
    expect(fireEvent.keyDown(box(), { key: "Enter", isComposing: true })).toBe(true)
    expect(sent).toHaveLength(0)
    expect(fireEvent.keyDown(box(), { key: "Enter" })).toBe(false)
    expect(sent).toHaveLength(1)
  })

  it("cannot send an empty question, by button or by key", () => {
    show()
    for (const empty of ["", "  \n "]) {
      type(empty)
      expect(button("Ask").disabled).toBe(true)
      fireEvent.keyDown(box(), { key: "Enter" })
    }
    expect(sent).toHaveLength(0)
  })

  it("takes 500 characters, and counts them only when it is nearly full", () => {
    show()
    expect(box().maxLength).toBe(500)
    type("a".repeat(449))
    expect(said()).not.toMatch(/characters? left/)
    type("a".repeat(450))
    expect(said()).toContain("50 characters left")
    type("a".repeat(499))
    expect(said()).toContain("1 character left")
  })

  it("lists every course, with a name of 200 characters too, and one that is not read cannot be chosen", () => {
    const long = "n".repeat(200)
    const six = [long, "Two", "Three", "Four", "Five"].map((title, i) => ({ id: `c${i}`, title, read: true }))
    show([], [...six, { id: "c9", title: "Six", read: false }])
    const options = within(course()).getAllByRole("option") as HTMLOptionElement[]
    expect(options.map((o) => [o.textContent, o.disabled])).toEqual([
      ["All courses", false],
      ...[long, "Two", "Three", "Four", "Five"].map((t) => [t, false]),
      ["Six (not read yet)", true],
    ])
    expect(within(area()).getAllByRole("option")).toHaveLength(STUDY_BODY_AREAS.length + 1)
  })

  it("is off when nothing has been read, and says what to do first", () => {
    show([before("a")], [{ ...COURSES[0], read: false }])
    for (const control of [box(), area(), course(), button("Ask")]) expect(control.disabled).toBe(true)
    const why = box()
      .getAttribute("aria-describedby")!
      .split(" ")
      .map((id) => document.getElementById(id)!.textContent)
    expect(why[0]).toContain("none have been read yet. Open a course to see how its files are doing.")
    fireEvent.click(button("Question a"))
    expect(button("Ask again").disabled).toBe(true)
  })

  it("with no course at all, says to add a course first, not to open one", () => {
    show([], [])
    expect(box().disabled).toBe(true)
    const why = document.getElementById("nothing-read")!.textContent
    expect(why).toBe("Answers come from your courses, and you have none yet. Add a course first, on the Courses tab.")
    expect(why).not.toContain("Open a course")
  })
})

describe("while it works", () => {
  it("says what is happening, to a screen reader too, and then that the answer is there", async () => {
    show()
    const status = screen.getByRole("status")
    expect(status.textContent).toBe("")
    askFor()
    expect(status.textContent).toBe(WAITING)
    expect(scrolledTo).toHaveBeenCalledExactlyOnceWith(status)
    expect(box().readOnly).toBe(true)
    // Off, and looking off.
    for (const choice of [area(), course()]) {
      expect(choice.disabled).toBe(true)
      expect(choice.className).toContain("disabled:opacity-50")
    }
    await answerWith(answer())
    expect(status.isConnected).toBe(true)
    expect(status.textContent).toBe("The answer is ready.")
    expect(box().readOnly).toBe(false)
    expect(refresh).toHaveBeenCalledTimes(1)
  })

  it("sends one question for two quick presses, whichever way they come", async () => {
    show([before("a")])
    type(QUESTION)
    const ask = button("Ask")
    // In one act: nothing is drawn again between them, so the button is not off yet.
    act(() => {
      ask.click()
      ask.click()
      box().dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }))
    })
    fireEvent.keyDown(box(), { key: "Enter" })
    fireEvent.submit(box().form!)
    fireEvent.click(button("Question a"))
    expect(button("Ask again").disabled).toBe(true)
    expect(sent).toHaveLength(1)
    await refuse("Broken.")
    act(() => {
      button("Try again").click()
      ask.click()
    })
    expect(sent).toHaveLength(2)
  })

  it("the answer to an earlier question never takes the place of a later one's", async () => {
    const first = show()
    askFor("First?")
    first.unmount()
    show()
    askFor("Second?")
    const [toFirst, toSecond] = waiting
    await act(async () => toSecond(reply({ answer: answer({ question: "Second?" }), problem: null })))
    await act(async () => toFirst(reply({ answer: answer({ question: "First?" }), problem: null })))
    expect(screen.getByRole("heading", { name: "Second?" })).toBeTruthy()
    expect(said()).not.toContain("First?")
    // The page he is on now is drawn again, so that the first one is in the recent questions.
    expect(refresh).toHaveBeenCalledTimes(2)
  })

  it("takes the last answer away when the next question is sent", async () => {
    show()
    askFor()
    await answerWith(answer())
    askFor("Another one?")
    expect(screen.queryByRole("heading", { name: QUESTION })).toBeNull()
    expect(screen.getByRole("status").textContent).toBe(WAITING)
  })

  it("then goes to the answer or the problem, unless he is somewhere else on the page by then", async () => {
    show([before("a")])
    askFor()
    await refuse("Broken.")
    expect(document.activeElement).toBe(screen.getByRole("alert").parentElement)
    fireEvent.click(button("Try again"))
    await answerWith(answer())
    const shown = screen.getByRole("region", { name: QUESTION })
    expect(document.activeElement).toBe(shown)
    expect(scrolledTo).toHaveBeenLastCalledWith(shown)
    askFor()
    button("Question a").focus()
    await answerWith(answer())
    expect(document.activeElement).toBe(button("Question a"))
  })
})

describe("the answer", () => {
  it.each([1, 8])("shows %i points, each with its course and its source, and empties the box", async (n) => {
    show()
    askFor()
    await answerWith(answer({ points: Array.from({ length: n }, (_, i) => point(i)) }))
    const shown = within(screen.getByRole("region", { name: QUESTION }))
    expect(shown.getAllByText(/^Point \d\.$/)).toHaveLength(n)
    expect(shown.getAllByRole("link", { name: "neck.pdf, page 4" })).toHaveLength(n)
    expect(shown.getAllByRole("list", { name: "Courses" }).map((l) => l.textContent)).toEqual(
      Array(n).fill("Neck basics"),
    )
    expect(box().value).toBe("")
    expect(said()).not.toMatch(/left out|had not been read|could not be|Nothing was guessed/)
  })

  it("says how many lines were left out, with the Overview's sentence", async () => {
    show()
    askFor()
    await answerWith(answer({ leftOut: 2 }))
    expect(said()).toContain("2 lines were left out because your files did not back them up.")
  })

  it("not covered by any course: says that nothing was guessed, and offers nothing more", async () => {
    show()
    askFor()
    await answerWith(notCovered())
    expect(screen.getByText(NOT_COVERED)).toBeTruthy()
    expect(screen.queryByRole("button", { name: "Ask all my courses" })).toBeNull()
    expect(said()).not.toContain("had not been read")
  })

  it.each([true, false])("not covered, says that it is on the gap list only when it is: %j", async (onGapList) => {
    show()
    askFor()
    await answerWith(notCovered({ onGapList }))
    expect(screen.getByText(NOT_COVERED)).toBeTruthy()
    onlyWhen(onGapList)
  })

  it("not covered by the part he chose: the same question can be asked of everything", async () => {
    show()
    fireEvent.change(course(), { target: { value: "c1" } })
    askFor()
    await answerWith(notCovered({ filtered: true, askedOf: ["Neck basics"] }))
    expect(screen.getByText(NOT_IN_PART)).toBeTruthy()
    expect(said()).not.toContain("Your courses don't cover")
    fireEvent.click(button("Ask all my courses"))
    expect(sent[1]).toEqual({ question: QUESTION, body_areas: [], course_ids: [] })
    expect([area().value, course().value]).toEqual(["", ""])
  })

  it("says which part it was asked of, as the list does, because the choices above may be changed by then", async () => {
    show()
    askFor()
    await answerWith(answer({ filtered: true, askedOf: ["Neck", "Shoulder rehab"] }))
    const shown = screen.getByRole("region", { name: QUESTION })
    expect(within(shown).getByText("Only in: Neck, Shoulder rehab")).toBeTruthy()
    askFor()
    await answerWith(answer())
    expect(said()).not.toContain("Only in")
  })

  it.each([
    ["covered", answer],
    ["not covered", notCovered],
  ])("%s, says how many files had not been read", async (_what, make) => {
    show()
    askFor()
    await answerWith(make({ unreadFiles: 2 }))
    expect(said()).toContain("2 of your files had not been read when this was asked, so they were not looked at.")
    askFor()
    await answerWith(make({ unreadFiles: 1 }))
    expect(said()).toContain("1 of your files had not been read when this was asked, so it was not looked at.")
  })

  it("is shown with what went wrong, which is said once and is not an alert", async () => {
    show()
    askFor()
    await answerWith(answer({ notChecked: 1 }), `${PART} ${NOT_SAVED}`)
    expect(said()!.split(PART)).toHaveLength(2)
    expect(said()).toContain(NOT_SAVED)
    expect(screen.getByText("Point 1.")).toBeTruthy()
    expect(screen.queryByRole("alert")).toBeNull()
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull()
  })
})

describe("when it goes wrong", () => {
  it("says the route's own sentence, keeps the question, and never looks like not covered", async () => {
    show()
    fireEvent.change(area(), { target: { value: "neck" } })
    askFor()
    await refuse("The AI balance is empty. Top it up, then press Try again.")
    expect(screen.getByRole("alert").textContent).toBe("The AI balance is empty. Top it up, then press Try again.")
    expect(screen.queryByRole("button", { name: "Look again" })).toBeNull()
    expect(said()).not.toMatch(/cover|guessed/)
    expect(screen.getByRole("status").textContent).toBe("")
    // The server is there, so the page can be drawn again: a course he chose may be gone.
    expect(refresh).toHaveBeenCalledTimes(1)
    expect(box().value).toBe(QUESTION)
    fireEvent.click(button("Try again"))
    expect(sent[1]).toEqual({ question: QUESTION, body_areas: ["neck"], course_ids: [] })
    expect(screen.queryByRole("alert")).toBeNull()
    await answerWith(answer())
    expect(screen.getByText("Point 1.")).toBeTruthy()
  })

  const LOST = [
    ["no answer came at all", () => NO_ANSWER],
    ["the answer broke off", () => new Response('{"answer":', { status: 200 })],
    ["the host gave up waiting", () => new Response("<html>", { status: 504 })],
  ] as const

  // That refresh would go to the login page, and his question would be gone.
  it("signed out: the page stays as it is, with his question", async () => {
    show()
    askFor()
    await respond(Response.json({ error: "You are signed out." }, { status: 401 }))
    expect(screen.getByRole("alert").textContent).toBe("You are signed out.")
    expect(box().value).toBe(QUESTION)
    expect(refresh).not.toHaveBeenCalled()
  })

  it.each(LOST)("%s: offers to look, not to ask again, because it may be answered and paid for", async (_what, res) => {
    show()
    askFor()
    await respond(res())
    expect(screen.getByRole("alert").textContent).toBe(
      "The connection was lost, but your question may still be answered. Wait a minute, then press Look again. Only ask it again if it is not in your recent questions.",
    )
    expect(said()).not.toMatch(/Failed to fetch|cover|guessed/)
    expect(box().value).toBe(QUESTION)
    expect(screen.getByRole("status").textContent).toBe("")
    expect(button("Look again")).toBeTruthy()
    expect(screen.queryByRole("button", { name: "Try again" })).toBeNull()
  })

  // A refresh that cannot reach the server takes the whole page away, and the browser's error page comes instead.
  it.each(LOST)("%s: nothing is drawn again by itself, also when he has gone to another page", async (_what, res) => {
    const page = show()
    askFor()
    await respond(res())
    expect(refresh).not.toHaveBeenCalled()
    page.unmount()
    const other = show()
    askFor()
    other.unmount()
    await respond(res())
    expect(refresh).not.toHaveBeenCalled()
  })
})

describe("Look again", () => {
  const status = () => screen.getByRole("status")
  const lose = async (recent: RecentQuestion[] = []) => {
    const page = show(recent)
    askFor()
    await respond(NO_ANSWER)
    return page
  }
  const look = () => fireEvent.click(button("Look again"))

  it.each([
    ["no answer", NO_ANSWER],
    ["an answer that the server is not there", new Response(null, { status: 502 })],
  ])("with %s it draws nothing again, and everything stays as it is", async (_what, res) => {
    await lose()
    look()
    expect(status().textContent).toBe("Looking again.")
    expect(scrolledTo).toHaveBeenLastCalledWith(status())
    await serverSays(res)
    expect(refresh).not.toHaveBeenCalled()
    expect(status().textContent).toBe("Still no connection.")
    expect(screen.getByRole("alert").textContent).toContain("The connection was lost")
    expect(box().value).toBe(QUESTION)
    // And he can press it again.
    look()
    expect(status().textContent).toBe("Looking again.")
    await serverIsThere()
    expect(refresh).toHaveBeenCalledTimes(1)
    expect(sent).toHaveLength(1)
  })

  it("draws the page again once the server has answered, once, and says when it is not there yet", async () => {
    await lose([before("a")])
    look()
    expect(refresh).not.toHaveBeenCalled()
    await serverIsThere()
    expect(refresh).toHaveBeenCalledTimes(1)
    expect(status().textContent).toBe("Not there yet.")
    expect(sent).toHaveLength(1)
  })

  it("asks the server with a request that public/sw.js leaves alone, that keeps no one signed in, and that ends", async () => {
    await lose()
    look()
    const [{ init }] = looks
    // sw.test.ts holds the worker to it. The framework answers this one by itself, without running the route.
    expect(init.method).toBe("OPTIONS")
    expect(init.credentials).toBe("omit")
    expect(init.signal).toBeInstanceOf(AbortSignal)
    expect(init.body).toBeUndefined()
  })

  it.each([
    ["a new question", [before("b"), before("a")]],
    ["one counted once more", [before("a", { timesAsked: 2 })]],
  ])("says that there is something new when the list comes back with %s", async (_what, now) => {
    const page = await lose([before("a")])
    look()
    await serverIsThere()
    page.rerender(<AskPanel areas={[...STUDY_BODY_AREAS]} courses={COURSES} recent={now} />)
    expect(status().textContent).toBe("There is something new in your recent questions.")
    // Still so when he looks once more: it is compared with the list from before he asked.
    look()
    await serverIsThere()
    expect(status().textContent).toBe("There is something new in your recent questions.")
  })

  it("does nothing on a second press while it looks, and asks nothing meanwhile", async () => {
    await lose()
    act(() => {
      button("Look again").click()
      button("Look again").click()
    })
    look()
    expect(looks).toHaveLength(1)
    expect(button("Ask").disabled).toBe(true)
    fireEvent.keyDown(box(), { key: "Enter" })
    await serverIsThere()
    expect(refresh).toHaveBeenCalledTimes(1)
    expect(sent).toHaveLength(1)
    expect(button("Ask").disabled).toBe(false)
  })

  it("does nothing on a second press while the list is still on its way", async () => {
    let arrive = () => {}
    // As the real one: the page stays in its transition until the list is there.
    const Held = () => {
      const [list, setList] = useState<Promise<RecentQuestion[]>>(FIRST)
      refresh.mockImplementation(() => {
        const next = new Promise<RecentQuestion[]>((ok) => (arrive = () => ok([before("a")])))
        startTransition(() => setList(next))
      })
      return <AskPanel areas={[...STUDY_BODY_AREAS]} courses={COURSES} recent={use(list)} />
    }
    const FIRST = Promise.resolve([before("a")])
    await act(async () => render(<Held />))
    askFor()
    await respond(NO_ANSWER)
    look()
    await serverIsThere()
    expect(status().textContent).toBe("Looking again.")
    look()
    fireEvent.keyDown(box(), { key: "Enter" })
    expect([looks.length, sent.length]).toEqual([0, 1])
    await act(async () => arrive())
    expect(status().textContent).toBe("Not there yet.")
    expect(refresh).toHaveBeenCalledTimes(1)
  })

  it("what it said goes away with the sentence it belongs to", async () => {
    await lose([before("a")])
    look()
    await serverIsThere()
    fireEvent.click(button("Question a"))
    fireEvent.click(button("Ask again"))
    expect(screen.queryByRole("alert")).toBeNull()
    expect(status().textContent).toBe("")
  })

  it("what it said goes away with the next question", async () => {
    await lose()
    look()
    await serverSays(NO_ANSWER)
    askFor()
    expect(status().textContent).toBe(WAITING)
    await respond(NO_ANSWER)
    expect(status().textContent).toBe("")
  })
})

describe("recent questions", () => {
  const rows = () => screen.getAllByRole("row").slice(1)

  describe("Delete", () => {
    let calls: string[]
    const answering = (status: number) =>
      vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
        calls.push(`${init.method} ${url}`)
        return status === 204 ? new Response(null, { status }) : Response.json({ error: "Not found" }, { status })
      })
    const openAndDelete = async () => {
      show([before("a"), before("b")])
      fireEvent.click(within(rows()[0]).getByRole("button", { name: "Question a" }))
      fireEvent.click(button("Delete"))
      return screen.findByRole("alertdialog")
    }
    beforeEach(() => void (calls = []))

    it("is in an opened question, beside Ask again, and only there", () => {
      show([before("a"), before("b")])
      expect(screen.queryByRole("button", { name: "Delete" })).toBeNull()
      fireEvent.click(within(rows()[0]).getByRole("button", { name: "Question a" }))
      expect(screen.getAllByRole("button", { name: "Delete" })).toHaveLength(1)
    })

    it("asks first, naming the question, and sends nothing on Cancel", async () => {
      answering(204)
      const dialog = await openAndDelete()
      expect(dialog.textContent).toContain(
        "This deletes “Question a” and its answer. If it is on your gap list, it goes from there too. This can't be undone.",
      )
      fireEvent.click(within(dialog).getByRole("button", { name: "Cancel" }))
      expect(calls).toEqual([])
    })

    it("deletes that question, and the list is fetched again", async () => {
      answering(204)
      const dialog = await openAndDelete()
      fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }))
      await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1))
      expect(calls).toEqual(["DELETE /api/admin/study/questions/a"])
    })

    it("when it is gone already, the list is fetched again too", async () => {
      answering(404)
      const dialog = await openAndDelete()
      fireEvent.click(within(dialog).getByRole("button", { name: "Delete" }))
      await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1))
    })
  })

  it("each says its question, its day and whether it was answered, in the order given", () => {
    show([before("a"), before("b", { ...notCovered(), question: "Question b", timesAsked: 3 })])
    expect(rows()).toHaveLength(2)
    const [a, b] = rows().map((r) => within(r))
    expect(a.getByRole("button").textContent).toBe("Question a")
    expect(a.getAllByText("19 Dec 2026")).not.toHaveLength(0)
    expect(a.getAllByText("Answered")).not.toHaveLength(0)
    expect(a.queryByText(/^Asked .* times$/)).toBeNull()
    expect(b.getAllByText("Not covered")).not.toHaveLength(0)
    expect(b.queryByText("Answered")).toBeNull()
    expect(b.getByText("Asked 3 times")).toBeTruthy()
    expect(said()).not.toMatch(/\bgap/i)
  })

  it("says what part a question was asked of", () => {
    show([before("a", { askedOf: ["Shoulder", "A course you removed"] }), before("b")])
    expect(within(rows()[0]).getByText("Only in: Shoulder, A course you removed")).toBeTruthy()
    expect(within(rows()[1]).queryByText(/Only in/)).toBeNull()
  })

  it("opens to the whole answer, and closes, without asking anything", () => {
    const gone = {
      courses: ["A course you removed"],
      sources: [{ label: "Source removed", href: null, pictureUrl: null }],
    }
    show([before("a", { points: [point(1), point(2, gone)], leftOut: 1, unreadFiles: 2, notChecked: 1 })])
    const toggle = button("Question a")
    expect(toggle.getAttribute("aria-expanded")).toBe("false")
    expect(screen.queryByText("Point 1.")).toBeNull()
    fireEvent.click(toggle)
    expect(toggle.getAttribute("aria-expanded")).toBe("true")
    const details = document.getElementById(toggle.getAttribute("aria-controls")!)!
    expect(within(details).getByRole("link", { name: "neck.pdf, page 4" })).toBeTruthy()
    expect(within(details).getByText("Source removed")).toBeTruthy()
    expect(within(details).getByText("A course you removed")).toBeTruthy()
    expect(details.textContent).toContain(PART)
    expect(details.textContent).toContain("2 of your files had not been read when this was asked")
    expect(details.textContent).toContain("1 line was left out because your files did not back it up.")
    fireEvent.click(toggle)
    expect(screen.queryByText("Point 1.")).toBeNull()
    expect(sent).toHaveLength(0)
    expect(refresh).not.toHaveBeenCalled()
  })

  it("a not covered one opens to the same words, with the files that were not read", () => {
    const part = { filtered: true, askedOf: ["Neck"], area: "neck" as const }
    show([
      before("a", notCovered({ question: "A?", unreadFiles: 1 })),
      before("b", { ...notCovered(), ...part, question: "B?" }),
    ])
    fireEvent.click(button("A?"))
    expect(screen.getByText(NOT_COVERED)).toBeTruthy()
    expect(said()).toContain("1 of your files had not been read")
    fireEvent.click(button("B?"))
    expect(screen.getByText(NOT_IN_PART)).toBeTruthy()
    // That button sends at once; here only Ask again is offered, which does not.
    expect(screen.queryByRole("button", { name: "Ask all my courses" })).toBeNull()
  })

  it.each([true, false])("one that is opened says that it is on the gap list only when it is: %j", (onGapList) => {
    show([before("a", notCovered({ question: "A?", onGapList }))])
    onlyWhen(false)
    fireEvent.click(button("A?"))
    onlyWhen(onGapList)
  })

  it("Ask again puts the question in the box with what it was asked of, and sends nothing", async () => {
    show([before("a", { area: "neck", courseId: "c2" }), before("b")])
    askFor()
    await refuse("Broken.")
    fireEvent.click(button("Question a"))
    fireEvent.click(button("Ask again"))
    expect([box().value, area().value, course().value]).toEqual(["Question a", "neck", "c2"])
    expect(document.activeElement).toBe(box())
    expect(sent).toHaveLength(1)
    // Try again would now be for another question than the one that failed.
    expect(screen.queryByRole("alert")).toBeNull()
    fireEvent.click(button("Question a"))
    fireEvent.click(button("Question b"))
    fireEvent.click(button("Ask again"))
    expect([box().value, area().value, course().value]).toEqual(["Question b", "", ""])
    expect(sent).toHaveLength(1)
  })

  it("says so when there are none", () => {
    show()
    expect(screen.getByText("No questions yet. Each one you ask is kept here with its answer.")).toBeTruthy()
  })

  // A1: on a phone a long question stopped after 2 lines. It is cut to 2 lines only from md, where the row is wide.
  it("shows a question of 500 characters whole on a phone, cut to 2 lines from md until it is opened", () => {
    const long = "Why ".repeat(125)
    show([before("a", { question: long })])
    const words = screen.getByText(long.trim())
    expect(words.className.split(" ")).toEqual(["md:line-clamp-2"])
    fireEvent.click(words.closest("button")!)
    expect(words.className).not.toContain("line-clamp")
  })
})
