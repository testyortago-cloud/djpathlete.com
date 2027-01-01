// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach } from "vitest"
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react"

const uploadToSignedUrl = vi.fn()
vi.mock("@/lib/firebase-client-upload", () => ({
  uploadToSignedUrl: (...a: unknown[]) => uploadToSignedUrl(...a),
}))
const readVideoSeconds = vi.fn()
const uploadResumable = vi.fn()
vi.mock("@/lib/study/video-upload", () => ({
  readVideoSeconds: (...a: unknown[]) => readVideoSeconds(...a),
  uploadResumable: (...a: unknown[]) => uploadResumable(...a),
  retryWhileDown: (fn: () => unknown) => fn(), // its waiting has its own tests
}))
const toastSuccess = vi.fn()
const toastError = vi.fn()
vi.mock("sonner", () => ({
  toast: { success: (...a: unknown[]) => toastSuccess(...a), error: (...a: unknown[]) => toastError(...a) },
}))
const refresh = vi.fn()
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh, push: vi.fn() }) }))

import { StudyUploader } from "@/components/admin/study/StudyUploader"
import { fileKey } from "@/lib/study/own-files"
import { OWN_CLOCK, THERE, connectionBack, cutConnection } from "./connection"
import { withKeyboard } from "./keyboard"

function file(path: string, bytes = 10) {
  const f = new File([new Uint8Array(bytes)], path.split("/").pop()!, { type: "application/pdf" })
  Object.defineProperty(f, "webkitRelativePath", { value: path })
  return f
}

// Answers every study route the way the real one does and records "METHOD url" in order.
// `read` is what "Read files" (POST courses/[id]/process) answers. By default it sends nothing, as for a course of
// Looms with no transcript, so the toast is only "N files added".
function stubFetch(
  opts: {
    failUploadUrlFor?: string
    confirmStatus?: number
    resumable?: boolean
    read?: { queued: number } | { status: number }
    /** What Study says when it is asked which course each file is from: a list of groups, or why it can't. */
    sorts?: ({ title: string; items: number[] }[] | string)[]
    /** What Loom calls each video, by its link. A link that is not here has no title to give. */
    loomTitles?: Record<string, string>
  } = {},
) {
  const calls: string[] = []
  const bodies: Record<string, unknown>[] = []
  let n = 0
  vi.stubGlobal(
    "fetch",
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? "GET"
      if (method === "OPTIONS") return THERE()
      if (url === "/api/session/alive") return Response.json({ alive: false })
      const body = init?.body ? JSON.parse(String(init.body)) : {}
      // Only looks a name up, so it is not one of the calls that add something.
      if (url === "/api/admin/study/files/loom-title")
        return Response.json({ title: opts.loomTitles?.[body.source_url] ?? null })
      calls.push(`${method} ${url}`)
      bodies.push({ url, ...body })
      const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status })
      n += 1
      if (url === "/api/admin/study/organize/suggest") {
        const said = opts.sorts!.shift()!
        return typeof said === "string" ? json({ error: said }, 502) : json({ groups: said })
      }
      if (url === "/api/admin/study/courses") return json({ course: { id: "c1" } }, 201)
      if (url === "/api/admin/study/courses/c1") return json({ course: { id: "c1" } })
      if (/^\/api\/admin\/study\/courses\/c[89]$/.test(url)) return json({ course: { id: url.slice(-2) } })
      if (/^\/api\/admin\/study\/courses\/c[189]\/process$/.test(url)) {
        const read = opts.read ?? { queued: 0 }
        return "status" in read
          ? json({ error: "We couldn't start reading this file. Press Try again." }, read.status)
          : json({ queued: read.queued, failed: 0 })
      }
      if (/^\/api\/admin\/study\/courses\/c[19]\/modules$/.test(url)) return json({ module: { id: `m${n}` } }, 201)
      if (url === "/api/admin/study/files/upload-url") {
        if (opts.failUploadUrlFor && body.filename === opts.failUploadUrlFor)
          return json({ error: "That file has no name." }, 400)
        return json(
          {
            file: { id: `f${n}` },
            uploadUrl: "https://signed",
            storagePath: "p",
            expiresInSeconds: 900,
            resumable: opts.resumable,
          },
          201,
        )
      }
      if (url.startsWith("/api/admin/study/files/f")) {
        if (method === "PATCH" && opts.confirmStatus)
          return json({ error: "The upload didn't finish. Try again." }, opts.confirmStatus)
        return json({ file: { id: "x" } })
      }
      return json({ error: "unexpected" }, 500)
    }),
  )
  // Non-enumerable, so `expect(calls).toEqual([...])` still compares only the requests.
  return Object.defineProperty(calls, "bodies", { value: bodies }) as string[] & { bodies: Record<string, unknown>[] }
}

function pick(files: File[], label = "Folder to add") {
  fireEvent.change(screen.getByLabelText(label), { target: { files } })
}
const uploadButton = () => screen.getByRole("button", { name: "Upload" })
const tick = () => fireEvent.click(screen.getByRole("checkbox", { name: /allowed to keep a copy/i }))

beforeEach(() => {
  vi.clearAllMocks()
  uploadToSignedUrl.mockResolvedValue(undefined)
})

describe("StudyUploader", () => {
  it("keeps Upload disabled until the box is ticked", async () => {
    stubFetch()
    render(<StudyUploader />)
    pick([file("Course/Week 1/a.pdf")])
    expect(await screen.findByText("Week 1")).toBeTruthy()
    expect((uploadButton() as HTMLButtonElement).disabled).toBe(true)
    tick()
    await waitFor(() => expect((uploadButton() as HTMLButtonElement).disabled).toBe(false))
  })

  it("lists refused files with the reason", async () => {
    stubFetch()
    render(<StudyUploader />)
    pick([file("Course/Week 1/a.pdf"), file("Course/Week 1/deck.pptx")])
    expect(await screen.findByText("deck.pptx")).toBeTruthy()
    expect(screen.getByText(/Slides can't be read directly/)).toBeTruthy()
  })

  it("asks for a course name when files have no folder", async () => {
    stubFetch()
    render(<StudyUploader />)
    pick([file("a.pdf")], "Files to add")
    const name = await screen.findByLabelText("Course name")
    tick()
    expect((uploadButton() as HTMLButtonElement).disabled).toBe(true)
    fireEvent.change(name, { target: { value: "Rehab basics" } })
    await waitFor(() => expect((uploadButton() as HTMLButtonElement).disabled).toBe(false))
  })

  it("sends a one-file course in order", async () => {
    const calls = stubFetch()
    render(<StudyUploader />)
    pick([file("Course/Week 1/a.pdf")])
    await screen.findByText("Week 1")
    tick()
    fireEvent.click(uploadButton())
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith("1 file added to Course"))
    expect(calls).toEqual([
      "POST /api/admin/study/courses",
      "PATCH /api/admin/study/courses/c1",
      "POST /api/admin/study/courses/c1/modules",
      "POST /api/admin/study/files/upload-url",
      expect.stringMatching(/^PATCH \/api\/admin\/study\/files\/f\d+$/),
      // Read files, as the course page's button would: once the file is in (H2).
      "POST /api/admin/study/courses/c1/process",
    ])
    expect(calls.some((c) => c.includes("/lessons"))).toBe(false)
    const sent = calls.bodies.find((b) => b.url === "/api/admin/study/files/upload-url")!
    expect(sent.module_id).toMatch(/^m\d+$/)
    expect(sent).not.toHaveProperty("lesson_id")
    expect(uploadToSignedUrl).toHaveBeenCalledTimes(1)
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1))
  })

  // Upload was grey and nothing said why. A hint that is not there any more means that it can be pressed.
  describe("what is left before Upload can be pressed", () => {
    const COURSES = [{ id: "c8", title: "Hip", allowed: true }]
    const hint = () => {
      const button = uploadButton() as HTMLButtonElement
      const said = document.getElementById(button.getAttribute("aria-describedby") ?? "")?.textContent ?? ""
      expect(button.disabled).toBe(said !== "")
      return said
    }
    const nameIt = (value: string) => fireEvent.change(screen.getByLabelText("Course name"), { target: { value } })

    it("is said step by step, and is gone when he can press it", async () => {
      stubFetch()
      render(<StudyUploader courses={COURSES} />)
      expect(hint()).toBe("To upload, add a file, a folder or a Loom link.")
      pick([file("a.pdf")], "Files to add")
      await screen.findByLabelText("Course name")
      expect(hint()).toBe("To upload, give the course a name and tick the box.")
      tick()
      expect(hint()).toBe("To upload, give the course a name.")
      nameIt("hip")
      expect(hint()).toBe("To upload, change the name.")
      nameIt("Knee")
      expect(hint()).toBe("")
      tick()
      expect(hint()).toBe("To upload, tick the box.")
    })

    it("a link that he pasted and did not add", () => {
      stubFetch()
      render(<StudyUploader />)
      const box = screen.getByLabelText("Paste a Loom link")
      // Add would only refuse this one.
      fireEvent.change(box, { target: { value: "https://example.com/video" } })
      expect(hint()).toBe("To upload, add a file, a folder or a Loom link.")
      fireEvent.change(box, { target: { value: "https://www.loom.com/share/abc123" } })
      expect(hint()).toBe('To upload, press "Add" next to the Loom link.')
      fireEvent.click(screen.getByRole("button", { name: "Add" }))
      expect(hint()).toBe("To upload, give the course a name and tick the box.")
    })

    // Six links, and Upload left out the one that was still in the box, with no word.
    it("a link still in the box stops it too, when there are others on the list", () => {
      stubFetch()
      render(<StudyUploader courseId="c9" saidAllowed />)
      const box = screen.getByLabelText("Paste a Loom link") as HTMLInputElement
      const type = (value: string) => fireEvent.change(box, { target: { value } })
      const add = () => fireEvent.click(screen.getByRole("button", { name: "Add" }))
      type("https://www.loom.com/share/abc123")
      add()
      expect(hint()).toBe("")
      type(" https://www.loom.com/share/def456 ")
      expect(hint()).toBe('To upload, press "Add" next to the Loom link.')
      add()
      expect(hint()).toBe("")
      expect(screen.getByText("2 Loom links")).toBeTruthy()
      // Add refuses these, so they must not hold him up.
      for (const refused of ["https://www.loom.com/share/abc123 ", "https://example.com/video"]) {
        type(refused)
        add()
        expect(box.value).toBe(refused)
        expect(hint()).toBe("")
      }
    })

    it("a file that is in no course, also when none is", async () => {
      stubFetch({ sorts: [[], [{ title: "Knee", items: [0] }]] })
      render(<StudyUploader courses={COURSES} />)
      pick([file("a.pdf"), file("b.pdf")], "Files to add")
      fireEvent.click(await screen.findByRole("button", { name: "Suggest courses for these" }))
      await screen.findByText(/^Study found no course for them/)
      // Not the box yet: where the files go decides if it is asked, and moving one can empty it.
      expect(hint()).toBe("To upload, move 2 files to a course.")
      fireEvent.click(screen.getByRole("button", { name: "Sort the 2 files not in a course yet" }))
      const name = await screen.findByDisplayValue("Knee")
      fireEvent.change(name, { target: { value: "" } })
      expect(hint()).toBe("To upload, move 1 file to a course and give each course its own name.")
      fireEvent.change(name, { target: { value: "hip" } }) // he has one of that name
      expect(hint()).toBe("To upload, move 1 file to a course and give each course its own name.")
      fireEvent.click(screen.getByRole("button", { name: "Take b.pdf off the list" }))
      expect(hint()).toBe("To upload, give each course its own name and tick the box.")
    })

    it("can't be pressed while Study sorts the files, also when nothing else is left", async () => {
      stubFetch({ sorts: [[{ title: "Knee", items: [0] }]] })
      render(<StudyUploader courses={COURSES} />)
      pick([file("a.pdf")], "Files to add")
      await screen.findByLabelText("Course name")
      nameIt("Knee")
      tick()
      expect(hint()).toBe("")
      fireEvent.click(screen.getByRole("button", { name: "Suggest a course for it" }))
      expect((uploadButton() as HTMLButtonElement).disabled).toBe(true)
      expect(screen.queryByText(/^To upload,/)).toBeNull()
      await screen.findByRole("button", { name: "Put them in one course" })
      expect(hint()).toBe("To upload, tick the box.")
    })

    it("says nothing of it while the page is busy and says so itself, and he can't upload without the video", async () => {
      stubFetch()
      let answer = (_: number) => {}
      readVideoSeconds.mockReturnValue(new Promise<number>((resolve) => (answer = resolve)))
      render(<StudyUploader />)
      const checking = () => screen.findByText("Checking how long your videos are…")
      const off = () => (uploadButton() as HTMLButtonElement).disabled
      pick([file("C/1/a.mp4")])
      await checking()
      expect(screen.queryByText(/^To upload,/)).toBeNull()
      expect(off()).toBe(true)
      answer(60)
      expect(await screen.findByText("To upload, tick the box.")).toBeTruthy()
      tick()
      expect(off()).toBe(false)
      readVideoSeconds.mockReturnValue(new Promise<number>(() => {}))
      pick([file("C/1/b.mp4")])
      await checking()
      expect(off()).toBe(true)
    })
  })

  // H2: nothing was read until he opened the course and pressed Read files. Reading never had a box to say yes in.
  describe("reading starts when the files are in", () => {
    const upload = async (files: File[], props: { courseId?: string } = {}) => {
      render(<StudyUploader {...props} />)
      pick(files, props.courseId ? "Files to add" : "Folder to add")
      await screen.findByText(/files?$/)
      tick()
      await waitFor(() => expect((uploadButton() as HTMLButtonElement).disabled).toBe(false))
      fireEvent.click(uploadButton())
    }
    const reads = (calls: string[]) => calls.filter((c) => c.endsWith("/process"))

    it("once for the course, after its last file, and the toast says it is being read", async () => {
      const calls = stubFetch({ read: { queued: 2 } })
      await upload([file("Course/Week 1/a.pdf"), file("Course/Week 1/b.pdf")])
      await waitFor(() =>
        expect(toastSuccess).toHaveBeenCalledWith("2 files added to Course. Study is reading them now."),
      )
      expect(reads(calls)).toEqual(["POST /api/admin/study/courses/c1/process"])
      expect(calls.at(-1)).toBe("POST /api/admin/study/courses/c1/process")
      expect(toastError).not.toHaveBeenCalled()
    })

    it("says it for one file too", async () => {
      stubFetch({ read: { queued: 1 } })
      await upload([file("Course/Week 1/a.pdf")])
      await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith("1 file added to Course. Study is reading it now."))
    })

    // Final review: the toast counted the files added but took "it"/"them" from the files sent to be read.
    it("names how many are being read when that is not the number added (a Loom still waits for its transcript)", async () => {
      stubFetch({ read: { queued: 1 } })
      await upload([file("Course/Week 1/a.pdf"), file("Course/Week 1/b.pdf")])
      await waitFor(() =>
        expect(toastSuccess).toHaveBeenCalledWith("2 files added to Course. Study is reading 1 file now."),
      )
    })

    it("names how many are being read when older files of the course go with it", async () => {
      stubFetch({ read: { queued: 3 } })
      await upload([file("a.pdf")], { courseId: "c9" })
      await waitFor(() =>
        expect(toastSuccess).toHaveBeenCalledWith(
          expect.stringMatching(/^1 file added to .*\. Study is reading 3 files now\.$/),
        ),
      )
    })

    it("of the course it was added to, when there is one", async () => {
      const calls = stubFetch({ read: { queued: 1 } })
      await upload([file("a.pdf")], { courseId: "c9" })
      await waitFor(() => expect(toastSuccess).toHaveBeenCalled())
      expect(reads(calls)).toEqual(["POST /api/admin/study/courses/c9/process"])
    })

    it("not for a course none of whose files went up", async () => {
      const calls = stubFetch({ failUploadUrlFor: "a.pdf", read: { queued: 1 } })
      await upload([file("Course/Week 1/a.pdf")])
      await screen.findByRole("button", { name: "Try again" })
      expect(reads(calls)).toEqual([])
    })

    it("when it cannot start, the files stay added and he is told to press Read files", async () => {
      stubFetch({ read: { status: 502 } })
      await upload([file("Course/Week 1/a.pdf")])
      await waitFor(() =>
        expect(toastError).toHaveBeenCalledWith(
          "Your files are added, but reading didn't start. Open the course and press Read files.",
        ),
      )
      expect(toastSuccess).toHaveBeenCalledWith("1 file added to Course")
      expect(screen.getByText("Done")).toBeTruthy()
    })

    it("after a file that failed goes up on Try again", async () => {
      const calls = stubFetch({ failUploadUrlFor: "a.pdf", read: { queued: 1 } })
      await upload([file("Course/Week 1/a.pdf")])
      const again = await screen.findByRole("button", { name: "Try again" })
      const retried = stubFetch({ read: { queued: 1 } })
      fireEvent.click(again)
      await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith("1 file added to Course. Study is reading it now."))
      expect(reads(calls)).toEqual([])
      expect(reads(retried)).toEqual(["POST /api/admin/study/courses/c1/process"])
    })
  })

  it("asks before the tab is closed while a file is uploading, and not once it is done", async () => {
    stubFetch()
    let finish = () => {}
    uploadToSignedUrl.mockImplementation(() => new Promise<void>((resolve) => (finish = resolve)))
    render(<StudyUploader />)
    pick([file("Course/Week 1/a.pdf")])
    await screen.findByText("Week 1")
    tick()
    const leave = () => window.dispatchEvent(new Event("beforeunload", { cancelable: true }))
    expect(leave()).toBe(true) // nothing uploading yet
    fireEvent.click(uploadButton())
    await screen.findByText("Uploading 0%")
    expect(leave()).toBe(false) // the browser asks
    finish()
    await screen.findByText("Done")
    expect(leave()).toBe(true)
  })

  it("keeps one status line on the page and changes its words as files are added", async () => {
    stubFetch({ failUploadUrlFor: "b.pdf" })
    let finish = () => {}
    uploadToSignedUrl.mockImplementation(() => new Promise<void>((resolve) => (finish = resolve)))
    render(<StudyUploader />)
    pick([file("Course/Week 1/a.pdf"), file("Course/Week 1/b.pdf")])
    await screen.findByText("Week 1")
    tick()
    fireEvent.click(uploadButton())
    await screen.findByText("Uploading 0%")
    const line = screen.getByRole("status")
    await waitFor(() => expect(line.textContent).toBe("0 of 2 files added. 1 failed."))
    finish()
    await waitFor(() => expect(line.textContent).toBe("1 of 2 files added. 1 failed."))
    expect(line.isConnected).toBe(true)
  })

  it("a failing file does not stop the others, and can be retried alone", async () => {
    const calls = stubFetch({ failUploadUrlFor: "b.pdf" })
    render(<StudyUploader />)
    pick([file("Course/Week 1/a.pdf"), file("Course/Week 1/b.pdf"), file("Course/Week 1/c.pdf")])
    await screen.findByText("Week 1")
    tick()
    fireEvent.click(uploadButton())
    await waitFor(() => expect(screen.getAllByText("Done")).toHaveLength(2))
    expect(screen.getByText(/Failed — That file has no name\./)).toBeTruthy()
    expect(screen.getAllByRole("button", { name: "Try again" })).toHaveLength(1)
    expect(toastSuccess).toHaveBeenCalledWith("2 files added to Course")

    const before = calls.length
    fireEvent.click(screen.getByRole("button", { name: "Try again" }))
    await waitFor(() => expect(calls.length).toBeGreaterThan(before))
    // Only that one file is redone: no new course or module.
    expect(calls.slice(before).every((c) => c.includes("/files/"))).toBe(true)
  })

  // A refresh that cannot reach the server takes the whole page away, and the browser's error page comes instead.
  it("without a connection the failed files stay on the page, each with Try again, until it is back", async () => {
    render(<StudyUploader />)
    pick([file("Course/Week 1/a.pdf"), file("Course/Week 1/b.pdf")])
    await screen.findByText("Week 1")
    tick()
    const looked = cutConnection()
    fireEvent.click(uploadButton())
    const failed = "Failed — No answer came back. Check your connection, then try again."
    await waitFor(() => expect(screen.getAllByText(failed)).toHaveLength(2))
    await screen.findByRole("button", { name: "Add another course" })
    expect(refresh).not.toHaveBeenCalled()
    await looked()
    const again = () => screen.getAllByRole("button", { name: "Try again" })
    fireEvent.click(again()[0])
    await looked(2)
    expect(refresh).not.toHaveBeenCalled()
    expect(again()).toHaveLength(2)

    stubFetch()
    fireEvent.click(again()[0])
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith("1 file added to Course"))
    await waitFor(() => expect(refresh).toHaveBeenCalledTimes(1))
    expect(again()).toHaveLength(1)
  })

  it("a course that was added shows on the page, also when the connection was gone just then", async () => {
    vi.useFakeTimers(OWN_CLOCK)
    stubFetch()
    const answered = fetch
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      if (init?.method === "OPTIONS") throw new TypeError("Failed to fetch")
      return answered(url, init)
    })
    render(<StudyUploader />)
    pick([file("Course/Week 1/a.pdf")])
    await screen.findByText("Week 1")
    tick()
    fireEvent.click(uploadButton())
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith("1 file added to Course"))
    expect(refresh).not.toHaveBeenCalled()
    await connectionBack()
    expect(refresh).toHaveBeenCalledTimes(1)
  })

  // jsdom lays nothing out: that the name is really there at 360 px was looked at in the browser.
  it("on a phone the whole name has a line of its own, however long the reason beside it is", async () => {
    stubFetch({ failUploadUrlFor: "b.pdf" })
    render(<StudyUploader />)
    pick([file("Course/Week 1/b.pdf")])
    await screen.findByText("Week 1")
    tick()
    fireEvent.click(uploadButton())
    const name = await screen.findByText("b.pdf")
    expect(name.className).toContain("max-sm:basis-[calc(100%-1.75rem)]")
    // Wrapped at every width now (L4), so no phone-only undoing of a cut-off line is needed.
    expect(name.className.split(" ")).toContain("wrap-anywhere")
    expect(name.className.split(" ")).not.toContain("truncate")
    expect(name.closest("li")!.className).toContain("max-sm:flex-wrap")
  })

  it("deletes the half-made file when the confirm fails, so a retry leaves no stuck row", async () => {
    const calls = stubFetch({ confirmStatus: 500 })
    render(<StudyUploader />)
    pick([file("Course/Week 1/a.pdf")])
    await screen.findByText("Week 1")
    tick()
    fireEvent.click(uploadButton())
    await screen.findByRole("button", { name: "Try again" })
    expect(screen.getByText(/Failed — The upload didn't finish\./)).toBeTruthy()
    expect(calls.filter((c) => /^DELETE \/api\/admin\/study\/files\/f\d+$/.test(c))).toHaveLength(1)
  })

  it("refuses a video over 4 hours before anything is sent, and keeps the others", async () => {
    readVideoSeconds.mockImplementation(async (f: File) => (f.name === "long.mp4" ? 4 * 3600 + 60 : 4 * 3600))
    const calls = stubFetch()
    render(<StudyUploader />)
    pick([file("Course/Week 1/long.mp4"), file("Course/Week 1/fine.mp4"), file("Course/Week 1/a.pdf")])
    expect(await screen.findByText("long.mp4")).toBeTruthy()
    expect(screen.getByText(/This video is over 4 hours\. Cut it into parts, then add them\./)).toBeTruthy()
    expect(screen.getByText("1 module · 2 files")).toBeTruthy()
    expect(readVideoSeconds).toHaveBeenCalledTimes(2) // never the PDF
    expect(calls).toEqual([])
  })

  it("a big file goes to its resumable session with progress, then is confirmed", async () => {
    readVideoSeconds.mockResolvedValue(60)
    let finish = () => {}
    uploadResumable.mockImplementation((_url: string, _file: File, onProgress: (e: { percent: number }) => void) => {
      onProgress({ percent: 42 })
      return new Promise<void>((r) => (finish = r))
    })
    const calls = stubFetch({ resumable: true })
    render(<StudyUploader />)
    pick([file("Course/Week 1/talk.mp4")])
    await screen.findByText("Week 1")
    tick()
    fireEvent.click(uploadButton())
    expect(await screen.findByText("Uploading 42%")).toBeTruthy()
    expect(calls.at(-1)).not.toMatch(/^PATCH .*files/)
    finish()
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith("1 file added to Course"))
    expect(uploadResumable.mock.calls[0][0]).toBe("https://signed")
    expect(uploadToSignedUrl).not.toHaveBeenCalled()
    // Then Read files, once it is in (H2).
    expect(calls.slice(-2)).toEqual([
      expect.stringMatching(/^PATCH \/api\/admin\/study\/files\/f\d+$/),
      "POST /api/admin/study/courses/c1/process",
    ])
  })

  describe("a big file that is in, when the confirm fails", () => {
    async function upload(opts: { resumable: boolean; confirmStatus?: number }) {
      readVideoSeconds.mockResolvedValue(60)
      uploadResumable.mockResolvedValue(undefined)
      const calls = stubFetch(opts)
      render(<StudyUploader />)
      pick([file("Course/Week 1/talk.mp4")])
      await screen.findByText("Week 1")
      tick()
      fireEvent.click(uploadButton())
      await screen.findByRole("button", { name: "Try again" })
      return calls
    }

    it.each([500, 502, 401])("a %i keeps it, says so, and Try again only confirms", async (confirmStatus) => {
      const opts = { resumable: true, confirmStatus: confirmStatus as number | undefined }
      const calls = await upload(opts)
      expect(
        screen.getByText(/Your file is uploaded, but we couldn't finish adding it\. Press Try again\./),
      ).toBeTruthy()
      expect(calls.filter((c) => c.startsWith("DELETE"))).toEqual([])

      const confirmed = calls.at(-1)
      const before = calls.length
      opts.confirmStatus = undefined // the server is back
      fireEvent.click(screen.getByRole("button", { name: "Try again" }))
      await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith("1 file added to Course"))
      // The same file, nothing sent again; then Read files, now that it is in (H2).
      expect(calls.slice(before)).toEqual([confirmed, "POST /api/admin/study/courses/c1/process"])
      expect(uploadResumable).toHaveBeenCalledTimes(1)
    })

    it("a refusal of the file itself removes it and shows the reason", async () => {
      const calls = await upload({ resumable: true, confirmStatus: 409 })
      expect(screen.getByText(/Failed — The upload didn't finish\./)).toBeTruthy()
      expect(calls.filter((c) => c.startsWith("DELETE"))).toHaveLength(1)
    })
  })

  it("a big upload that gives up shows its own message", async () => {
    readVideoSeconds.mockResolvedValue(60)
    uploadResumable.mockRejectedValue(new Error("The upload stopped. Check your connection, then press Try again."))
    stubFetch({ resumable: true })
    render(<StudyUploader />)
    pick([file("Course/Week 1/talk.mp4")])
    await screen.findByText("Week 1")
    tick()
    fireEvent.click(uploadButton())
    expect(await screen.findByText(/Failed — The upload stopped\. Check your connection/)).toBeTruthy()
  })

  // He pasted six links and the page said "6 files": he could not see which.
  describe("what he is adding", () => {
    const LINK = "https://www.loom.com/share/abc123"
    const OTHER = "https://www.loom.com/share/def456"
    function paste(url: string) {
      fireEvent.change(screen.getByLabelText("Paste a Loom link"), { target: { value: url } })
      fireEvent.click(screen.getByRole("button", { name: "Add" }))
    }
    const rows = (list: HTMLElement) =>
      within(list)
        .getAllByRole("listitem")
        .map((li) => li.textContent)

    it("is listed by name and size, under its module", async () => {
      stubFetch()
      render(<StudyUploader />)
      pick([file("Course/Week 1/a.pdf", 2048), file("Course/Week 1/b.pdf"), file("Course/notes.pdf")])
      expect(rows(await screen.findByRole("list", { name: "Week 1" }))).toEqual(["a.pdf2 KB", "b.pdf10 B"])
      expect(rows(screen.getByRole("list", { name: "Not in a module" }))).toEqual(["notes.pdf10 B"])
      expect(screen.getByText("1 module · 3 files")).toBeTruthy()
    })

    // "0 modules" and "Not in a module" mean nothing to somebody who made none.
    it("says nothing of modules when there are none", async () => {
      stubFetch()
      const { container } = render(<StudyUploader />)
      pick([file("a.pdf"), file("b.pdf")], "Files to add")
      expect(rows(await screen.findByRole("list", { name: "Files" }))).toEqual(["a.pdf10 B", "b.pdf10 B"])
      expect(screen.getAllByText("2 files")).toHaveLength(1)
      expect(container.textContent).not.toMatch(/module/i)
    })

    it("shows each Loom by its title, else by its link, and opens it in a new tab", async () => {
      stubFetch({ loomTitles: { [LINK]: "Shoulder rehab, part 1" } })
      render(<StudyUploader courseId="c9" />)
      paste(LINK)
      paste(OTHER)
      await screen.findByText("Shoulder rehab, part 1")
      expect(screen.getByText(OTHER)).toBeTruthy()
      expect(screen.getByText("2 Loom links")).toBeTruthy()
      const open = screen.getByRole("link", { name: "Open in Loom: Shoulder rehab, part 1" }) as HTMLAnchorElement
      expect([open.href, open.target, open.rel]).toEqual([LINK, "_blank", "noopener noreferrer"])
      expect((screen.getByRole("link", { name: `Open in Loom: ${OTHER}` }) as HTMLAnchorElement).href).toBe(OTHER)
      // The list that shows how each one is going says the same names.
      tick()
      fireEvent.click(uploadButton())
      expect(await screen.findByText("Loom link: Shoulder rehab, part 1")).toBeTruthy()
    })

    it("still lists a Loom when its title can't be looked up", async () => {
      vi.stubGlobal("fetch", () => Promise.reject(new TypeError("Failed to fetch")))
      render(<StudyUploader courseId="c9" />)
      paste(LINK)
      expect(await screen.findByText(LINK)).toBeTruthy()
    })

    it("asks which course a Loom is from by its title", async () => {
      const calls = stubFetch({ loomTitles: { [LINK]: "Shoulder rehab, part 1" }, sorts: [[]] })
      render(<StudyUploader />)
      paste(LINK)
      await screen.findByText("Shoulder rehab, part 1")
      fireEvent.click(screen.getByRole("button", { name: "Suggest a course for it" }))
      await waitFor(() => expect(calls.bodies[0]?.items).toEqual(["Loom link: Shoulder rehab, part 1"]))
    })
  })

  // A wrong file could not be taken off: the only way was to refresh the page and choose everything again.
  describe("taking one off the list", () => {
    const [A, B, C] = ["a", "b", "c"].map((id) => `https://www.loom.com/share/${id}`)
    const off = (name: string) => screen.getByRole("button", { name: `Take ${name} off the list` })
    const offs = () =>
      screen.queryAllByRole("button", { name: /off the list$/ }).map((b) => b.getAttribute("aria-label")!.slice(5, -13))
    function paste(url: string) {
      fireEvent.change(screen.getByLabelText("Paste a Loom link"), { target: { value: url } })
      fireEvent.click(screen.getByRole("button", { name: "Add" }))
    }

    it("sends the others, and only them", async () => {
      const calls = stubFetch()
      render(<StudyUploader courseId="c9" />)
      pick([file("a.pdf"), file("b.pdf")], "Files to add")
      ;[A, B, C].forEach(paste)
      await screen.findByText("a.pdf")
      fireEvent.click(off("a.pdf"))
      fireEvent.click(off(A))
      fireEvent.click(off(B))
      expect(offs()).toEqual(["b.pdf", C])
      paste(B)
      expect(offs()).toEqual(["b.pdf", C, B])
      tick()
      fireEvent.click(uploadButton())
      await waitFor(() => expect(toastSuccess).toHaveBeenCalled())
      const sent = calls.bodies.filter((b) => b.url === "/api/admin/study/files/upload-url")
      expect(sent.map((b) => b.filename ?? b.source_url).sort()).toEqual([B, C, "b.pdf"].sort())
    })

    it("a second click of a double-click takes off nothing more", async () => {
      stubFetch()
      render(<StudyUploader courseId="c9" />)
      pick([file("a.pdf"), file("b.pdf")], "Files to add")
      await screen.findByText("a.pdf")
      fireEvent.click(off("a.pdf"), { detail: 1 })
      fireEvent.click(off("b.pdf"), { detail: 2 })
      expect(offs()).toEqual(["b.pdf"])
      fireEvent.click(off("b.pdf"), { detail: 3 }) // he goes on pressing
      expect(offs()).toEqual([])
    })

    // What is under a file that goes moves up: Upload and the box he ticks were under the mouse for the second click.
    it("nor does it press anything else in the box", async () => {
      const calls = stubFetch()
      const own = { [fileKey({ name: "a.pdf", size: 10 })]: "Shoulder" }
      const page = render(<StudyUploader courseId="c9" saidAllowed own={own} />)
      pick([file("a.pdf"), file("b.pdf")], "Files to add")
      fireEvent.click(await screen.findByRole("button", { name: "Take it off the list" }), { detail: 1 })
      fireEvent.click(uploadButton(), { detail: 2 })
      expect(calls).toEqual([])
      expect(offs()).toEqual(["b.pdf"])
      page.unmount()
      render(<StudyUploader courseId="c9" />)
      fireEvent.click(screen.getByRole("checkbox"), { detail: 2 })
      expect(screen.getByRole("checkbox").getAttribute("aria-checked")).toBe("false")
    })

    it("with the keyboard, when it was the only one of its module", async () => {
      stubFetch()
      withKeyboard()
      render(<StudyUploader />)
      pick([file("C/1/a.pdf"), file("C/2/b.pdf"), file("C/3/c.pdf"), file("C/z.pdf")])
      await screen.findByText("a.pdf")
      for (const [name, next] of [
        ["a.pdf", "b.pdf"],
        ["b.pdf", "c.pdf"],
        ["c.pdf", "z.pdf"],
      ]) {
        off(name).focus()
        fireEvent.click(off(name))
        expect(document.activeElement).toBe(off(next))
      }
      vi.restoreAllMocks()
    })

    it("the last one leaves the box as it was at first: what comes next is asked for again", async () => {
      stubFetch()
      render(<StudyUploader />)
      pick([file("a.pdf")], "Files to add")
      fireEvent.change(await screen.findByLabelText("Course name"), { target: { value: "Neck" } })
      tick()
      fireEvent.click(off("a.pdf"))
      expect(screen.queryByLabelText("Course name")).toBeNull()
      expect(screen.getByRole("checkbox").getAttribute("aria-checked")).toBe("false")
      pick([file("b.pdf")], "Files to add")
      expect(((await screen.findByLabelText("Course name")) as HTMLInputElement).value).toBe("")
    })

    it("also from a course that Study put it in, and the others stay where they are", async () => {
      stubFetch({ sorts: [[{ title: "Neck", items: [0, 1, 2] }]] })
      render(<StudyUploader />)
      ;[A, B, C].forEach(paste)
      fireEvent.click(await screen.findByRole("button", { name: "Suggest courses for these" }))
      const card = within(await screen.findByRole("region", { name: "Neck" }))
      fireEvent.click(off(`Loom link: ${A}`))
      expect(card.getAllByRole("listitem")).toHaveLength(2)
      expect(offs()).toEqual([`Loom link: ${B}`, `Loom link: ${C}`])
      // One added after that is not taken for the one he took off.
      paste(A)
      expect(card.getAllByRole("listitem")).toHaveLength(2)
      expect(offs()).toEqual([`Loom link: ${B}`, `Loom link: ${C}`, `Loom link: ${A}`])
    })

    it("with the keyboard: on the next one, else the one before, else the button to choose files", async () => {
      stubFetch()
      withKeyboard()
      render(<StudyUploader courseId="c9" />)
      pick([file("a.pdf"), file("b.pdf"), file("c.pdf")], "Files to add")
      await screen.findByText("a.pdf")
      for (const [name, next] of [
        ["b.pdf", "c.pdf"],
        ["c.pdf", "a.pdf"],
      ]) {
        off(name).focus()
        fireEvent.click(off(name))
        expect(document.activeElement).toBe(off(next))
      }
      fireEvent.click(off("a.pdf"))
      expect(document.activeElement).toBe(screen.getByRole("button", { name: "Choose files" }))
      vi.restoreAllMocks()
    })
  })

  // The same deck twice is read twice and comes up twice in every answer.
  describe("what he has already", () => {
    const ID = "0281766fa2d04bb788eaf19e65135184"
    const LINK = `https://www.loom.com/share/${ID}`
    const OWN = { [fileKey({ name: "a.pdf", size: 10 })]: "Shoulder", [fileKey({ url: LINK })]: "My Looms" }
    const COURSES = [{ id: "c9", title: "Nuances of the Neck", allowed: true }]
    const pasteLink = (url: string) => {
      fireEvent.change(screen.getByLabelText("Paste a Loom link"), { target: { value: url } })
      fireEvent.click(screen.getByRole("button", { name: "Add" }))
    }
    const off = () => (uploadButton() as HTMLButtonElement).disabled

    it("is said under its name, and it can still be added", async () => {
      stubFetch()
      render(<StudyUploader courseId="c9" saidAllowed own={OWN} />)
      // Another file of the same name is not it.
      pick([file("x/a.pdf"), file("y/a.pdf", 11)], "Files to add")
      pasteLink(`${LINK}?sid=1`)
      await waitFor(() =>
        expect(screen.getAllByText(/^You already have this/).map((e) => e.textContent)).toEqual([
          `You already have this in "Shoulder".`,
          `You already have this in "My Looms".`,
        ]),
      )
      expect(screen.getByText(/^You already have 2 of these/)).toBeTruthy()
      expect(off()).toBe(false)
    })

    it("can be taken off all at once", async () => {
      stubFetch()
      render(<StudyUploader courseId="c9" saidAllowed own={OWN} />)
      pick([file("a.pdf"), file("b.pdf")], "Files to add")
      pasteLink(LINK)
      fireEvent.click(await screen.findByRole("button", { name: "Take them off the list" }))
      expect(screen.queryByText(/^You already have/)).toBeNull()
      expect(screen.getByText("1 file")).toBeTruthy()
      expect(screen.getByText("b.pdf")).toBeTruthy()
    })

    it("is said on the board too", async () => {
      stubFetch({ sorts: [[{ title: "Neck", items: [0] }]] })
      render(<StudyUploader courses={COURSES} own={OWN} />)
      pick([file("a.pdf")], "Files to add")
      fireEvent.click(await screen.findByRole("button", { name: "Suggest a course for it" }))
      const card = within(await screen.findByRole("region", { name: "Neck" }))
      expect(card.getByText(`You already have this in "Shoulder".`)).toBeTruthy()
      fireEvent.click(screen.getByRole("button", { name: "Take it off the list" }))
      expect(screen.queryByRole("region", { name: "Neck" })).toBeNull()
    })

    it("a Loom that is on the list is not added twice", () => {
      stubFetch()
      render(<StudyUploader courseId="c9" />)
      pasteLink(LINK)
      pasteLink(`${LINK}?sid=1`)
      expect(screen.getByText("That Loom is on your list already.")).toBeTruthy()
      expect(screen.getByText("1 Loom link")).toBeTruthy()
    })

    it("one that is on the list twice says so, and is not counted with those he has", async () => {
      stubFetch()
      render(<StudyUploader />)
      pick([file("C/1/a.pdf"), file("C/2/a.pdf"), file("C/2/b.pdf")])
      const said = await screen.findByText("This is on your list twice.")
      expect(said.closest("ul")!.getAttribute("aria-label")).toBe("2")
      expect(screen.queryByText(/^You already have/)).toBeNull()
    })

    it("loose files can't be given the name of a folder on the list", async () => {
      stubFetch()
      render(<StudyUploader courses={COURSES} />)
      pick([file("Hip/a.pdf")])
      pick([file("b.pdf")], "Files to add")
      fireEvent.change(await screen.findByLabelText("Course name"), { target: { value: "hip" } })
      tick()
      expect(off()).toBe(true)
      expect(screen.getByRole("alert").textContent).toBe(
        `A folder on this list is called "Hip" too. Change the name you typed.`,
      )
    })

    it("a course of that name is not made again: he changes the name, or adds the files there", async () => {
      stubFetch()
      render(<StudyUploader courses={COURSES} />)
      pick([file("a.pdf")], "Files to add")
      const name = await screen.findByLabelText("Course name")
      tick()
      fireEvent.change(name, { target: { value: " nuances  of the neck" } })
      expect(off()).toBe(true)
      expect(screen.getByRole("alert").textContent).toBe(
        `You already have a course called "Nuances of the Neck". Change the name here, or open that course and add the files there.`,
      )
      fireEvent.change(name, { target: { value: "Nuances of the Neck 2" } })
      expect(off()).toBe(false)
      expect(screen.getByRole("alert").textContent).toBe("")
    })

    // Its name can't be changed here, so he is told and not stopped.
    it("a folder named as a course he has says that it makes a second one", async () => {
      stubFetch()
      render(<StudyUploader courses={COURSES} />)
      pick([file("Nuances of the Neck/a.pdf"), file("Hip/b.pdf")])
      tick()
      const said = await screen.findAllByText(/^You already have a course/)
      expect(said.map((e) => e.textContent)).toEqual([
        "You already have a course with this name. Uploading this folder makes a second one. To add to the one you have, open that course and add the files there.",
      ])
      expect(off()).toBe(false)
    })
  })

  describe("with courseId (adding to a course that exists)", () => {
    it("asks for no course name, makes no course, and sends loose files and Loom links to that course", async () => {
      const calls = stubFetch()
      const bodies: Record<string, unknown>[] = []
      const real = fetch as unknown as (u: string, i?: RequestInit) => Promise<Response>
      vi.stubGlobal("fetch", (u: string, i?: RequestInit) => {
        if (i?.body) bodies.push({ url: u, ...JSON.parse(String(i.body)) })
        return real(u, i)
      })
      render(<StudyUploader courseId="c9" />)
      pick([file("a.pdf")], "Files to add")
      fireEvent.change(screen.getByLabelText("Paste a Loom link"), {
        target: { value: "https://www.loom.com/share/abc123" },
      })
      fireEvent.click(screen.getByRole("button", { name: "Add" }))
      await screen.findByText("1 file · 1 Loom link")
      expect(screen.queryByLabelText("Course name")).toBeNull()
      tick()
      await waitFor(() => expect((uploadButton() as HTMLButtonElement).disabled).toBe(false))
      fireEvent.click(uploadButton())
      await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith("2 files added to this course"))
      expect(calls).not.toContain("POST /api/admin/study/courses")
      const sent = bodies.filter((b) => b.url === "/api/admin/study/files/upload-url")
      expect(sent).toHaveLength(2)
      expect(sent.every((b) => b.course_id === "c9" && b.module_id === undefined)).toBe(true)
      expect(sent.some((b) => b.kind === "loom" && b.source_url === "https://www.loom.com/share/abc123")).toBe(true)
    })

    // C6: the box came back empty, as if his answer was lost.
    it("does not ask again on a course he said it for, and leaves the day he said it as it is", async () => {
      const calls = stubFetch()
      render(<StudyUploader courseId="c9" saidAllowed />)
      expect(screen.queryByRole("checkbox")).toBeNull()
      expect(screen.getByText("You said you may keep a copy of this course.")).toBeTruthy()
      expect((uploadButton() as HTMLButtonElement).disabled).toBe(true)
      pick([file("a.pdf")], "Files to add")
      await waitFor(() => expect((uploadButton() as HTMLButtonElement).disabled).toBe(false))
      fireEvent.click(uploadButton())
      await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith("1 file added to this course"))
      expect(calls).not.toContain("PATCH /api/admin/study/courses/c9")
      fireEvent.click(screen.getByRole("button", { name: "Add more files" }))
      expect(screen.getByText("You said you may keep a copy of this course.")).toBeTruthy()
    })

    it("asks on a course he has not said it for, and saves that he did", async () => {
      const calls = stubFetch()
      render(<StudyUploader courseId="c9" saidAllowed={false} />)
      pick([file("a.pdf")], "Files to add")
      await screen.findByText("1 file")
      expect((uploadButton() as HTMLButtonElement).disabled).toBe(true)
      tick()
      fireEvent.click(uploadButton())
      await waitFor(() => expect(toastSuccess).toHaveBeenCalled())
      expect(calls).toContain("PATCH /api/admin/study/courses/c9")
    })

    it("says how to get the link when what he pasted is not one, and keeps it in the box", () => {
      render(<StudyUploader courseId="c9" />)
      const box = screen.getByLabelText("Paste a Loom link") as HTMLInputElement
      fireEvent.change(box, { target: { value: "https://example.com/video" } })
      fireEvent.click(screen.getByRole("button", { name: "Add" }))
      screen.getByText("That doesn't look like a Loom link. Open the video in Loom, copy its link, then paste it here.")
      expect(box.value).toBe("https://example.com/video")
    })

    it("turns a dropped folder's sub-folders into modules of that course", async () => {
      const calls = stubFetch()
      render(<StudyUploader courseId="c9" />)
      pick([file("Course/Week 1/a.pdf")])
      await screen.findByText("Week 1")
      // The folder is not a new course here: its name is shown as where the files came from.
      expect(screen.getByText("From folder Course")).toBeTruthy()
      expect(screen.queryByText("Course")).toBeNull()
      tick()
      fireEvent.click(uploadButton())
      await waitFor(() => expect(toastSuccess).toHaveBeenCalled())
      expect(calls).not.toContain("POST /api/admin/study/courses")
      expect(calls).toContain("POST /api/admin/study/courses/c9/modules")
    })
  })

  describe("loose files of more than one course", () => {
    const COURSES = [
      { id: "c9", title: "Nuances of the Neck", allowed: true },
      { id: "c8", title: "Shoulder", allowed: false },
    ]
    const FILES = ["neck part 2.pdf", "ACL 1.pdf", "ACL 2.pdf", "scan 4.pdf"]
    const SAID = [
      { title: "Nuances of the neck", items: [0] },
      { title: "ACL rehab", items: [1, 2] },
    ]
    const SORT = "Suggest courses for these"
    const press = (name: string) => fireEvent.click(screen.getByRole("button", { name }))
    const cards = () =>
      screen.getAllByRole("region").map((card) => [
        card.getAttribute("aria-label"),
        ...within(card)
          .queryAllByRole("button", { name: /^Move / })
          .map((b) => b.getAttribute("aria-label")!.slice(5)),
      ])
    async function move(name: string, to: string) {
      fireEvent.pointerDown(screen.getByRole("button", { name: `Move ${name}` }), { button: 0, ctrlKey: false })
      fireEvent.click(within(await screen.findByRole("menu")).getByRole("menuitem", { name: to }))
    }
    async function chosen(names = FILES, courses = COURSES) {
      render(<StudyUploader courses={courses} />)
      pick(
        names.map((name) => file(name)),
        "Files to add",
      )
      await screen.findByLabelText("Course name")
    }
    async function sorted(sorts: NonNullable<Parameters<typeof stubFetch>[0]>["sorts"] = [SAID]) {
      const calls = stubFetch({ sorts, read: { queued: 0 } })
      await chosen()
      press(SORT)
      await screen.findByRole("button", { name: "Put them in one course" })
      return calls
    }

    it("are shown under the course that Study says, one he has or a new one. Nothing is uploaded", async () => {
      const calls = await sorted()
      expect(cards()).toEqual([
        ["Nuances of the Neck", "neck part 2.pdf"],
        ["ACL rehab", "ACL 1.pdf", "ACL 2.pdf"],
        ["Not in a course yet", "scan 4.pdf"],
      ])
      expect(screen.getByText("Already in your library")).toBeTruthy()
      expect((screen.getByLabelText("Name of the course") as HTMLInputElement).value).toBe("ACL rehab")
      expect(calls).toEqual(["POST /api/admin/study/organize/suggest"])
      expect(calls.bodies[0]).toMatchObject({
        kind: "upload",
        groups: ["Nuances of the Neck", "Shoulder"],
        items: FILES,
      })
    })

    it("can't be uploaded while one is in no course, or a course has no name", async () => {
      await sorted()
      tick()
      const off = () => (uploadButton() as HTMLButtonElement).disabled
      expect(off()).toBe(true)
      await move("scan 4.pdf", "New course…")
      tick()
      expect(off()).toBe(true)
      fireEvent.change(screen.getAllByLabelText("Name of the course")[1], { target: { value: "Scans" } })
      expect(off()).toBe(false)
    })

    it("go to the course they are under: a new one is made once, and the day he may keep a copy is not changed", async () => {
      const calls = await sorted()
      await move("scan 4.pdf", "Nuances of the Neck")
      expect(screen.getByText("I'm allowed to keep a copy of these courses")).toBeTruthy()
      tick()
      fireEvent.click(uploadButton())
      await waitFor(() => expect(toastSuccess).toHaveBeenCalledTimes(2))
      const sent = calls.bodies.filter((b) => b.url === "/api/admin/study/files/upload-url")
      expect(sent.map((b) => [b.filename, b.course_id]).sort()).toEqual([
        ["ACL 1.pdf", "c1"],
        ["ACL 2.pdf", "c1"],
        ["neck part 2.pdf", "c9"],
        ["scan 4.pdf", "c9"],
      ])
      const made = calls.bodies.filter((b) => b.url === "/api/admin/study/courses")
      expect(made.map((b) => b.title)).toEqual(["ACL rehab"])
      expect(calls.filter((c) => c.startsWith("PATCH /api/admin/study/courses/"))).toEqual([
        "PATCH /api/admin/study/courses/c1",
      ])
      expect(toastSuccess.mock.calls.map((c) => c[0]).sort()).toEqual([
        "2 files added to ACL rehab",
        "2 files added to Nuances of the Neck",
      ])
    })

    it("does not ask if he may keep a copy when every course is one he said it for", async () => {
      const calls = stubFetch({ sorts: [[{ title: "Nuances of the Neck", items: [0] }]] })
      await chosen([FILES[0]])
      press("Suggest a course for it")
      await screen.findByText("You said you may keep a copy of this course.")
      expect(screen.queryByRole("checkbox")).toBeNull()
      fireEvent.click(uploadButton())
      await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith("1 file added to Nuances of the Neck"))
      expect(calls.filter((c) => c.startsWith("PATCH /api/admin/study/courses/"))).toEqual([])
    })

    it("asks it, and saves it, for one he has not said it for", async () => {
      const calls = await sorted([[{ title: "Shoulder", items: [0, 1, 2, 3] }]])
      tick()
      fireEvent.click(uploadButton())
      await waitFor(() => expect(toastSuccess).toHaveBeenCalled())
      expect(calls).toContain("PATCH /api/admin/study/courses/c8")
      expect(calls).not.toContain("POST /api/admin/study/courses")
    })

    it("sorts only what is left the next time, and keeps what he did", async () => {
      const calls = await sorted([SAID, [{ title: "Scans", items: [0] }]])
      fireEvent.change(screen.getByLabelText("Name of the course"), { target: { value: "Knee" } })
      press("Sort the 1 file not in a course yet")
      await waitFor(() => expect(cards().at(-1)).toEqual(["Not in a course yet"]))
      expect(cards().slice(1, 3)).toEqual([
        ["Knee", "ACL 1.pdf", "ACL 2.pdf"],
        ["Scans", "scan 4.pdf"],
      ])
      expect(calls.bodies[1]).toMatchObject({
        groups: ["Nuances of the Neck", "Knee", "Shoulder"],
        items: ["scan 4.pdf"],
      })
    })

    it("can be sorted by hand when Study can't say", async () => {
      await sorted(["Study could not suggest anything just now."])
      expect(screen.getAllByRole("alert").map((a) => a.textContent)).toContain(
        "Study could not suggest anything just now.",
      )
      expect(cards()).toEqual([["Not in a course yet", ...FILES]])
      // Every course he has is there to choose.
      await move("ACL 1.pdf", "Shoulder")
      expect(cards()[0]).toEqual(["Shoulder", "ACL 1.pdf"])
    })

    const off = () => (uploadButton() as HTMLButtonElement).disabled
    const alerts = () => screen.getAllByRole("alert").map((a) => a.textContent)
    const nameIt = (value: string, at = 0) =>
      fireEvent.change(screen.getAllByLabelText("Name of the course")[at], { target: { value } })

    // Each new course is made anew: two of one name would be two courses with half of the files each.
    it("can't be uploaded to a new course that is called as another, and says what to do", async () => {
      await sorted([[...SAID, { title: "Scans", items: [3] }]])
      tick()
      expect(off()).toBe(false)
      nameIt(" acl  REHAB ", 1)
      expect(off()).toBe(true)
      expect(alerts()).toContain(
        `Two courses here are called "ACL rehab". Move the files into one of them, or change a name.`,
      )
      nameIt("shoulder", 1)
      expect(off()).toBe(true)
      expect(alerts()).toContain(
        `You already have a course called "Shoulder". Move the files to it, or change the name here.`,
      )
      // Two without a name are not two of one name.
      nameIt("", 0)
      nameIt("", 1)
      expect(alerts().join("")).toBe("")
      nameIt("ACL rehab", 0)
      nameIt("Scans", 1)
      expect(off()).toBe(false)
      expect(alerts().join("")).toBe("")
    })

    it("does not mind an empty one of that name: it is not made", async () => {
      await sorted([[...SAID, { title: "Scans", items: [3] }]])
      tick()
      await move("scan 4.pdf", "ACL rehab")
      nameIt("ACL rehab", 1)
      expect(off()).toBe(false)
    })

    it("a course that is not there any more, as in another business, leaves its files to sort", async () => {
      stubFetch({ sorts: [SAID] })
      const { rerender } = render(<StudyUploader courses={COURSES} />)
      pick(
        FILES.map((name) => file(name)),
        "Files to add",
      )
      press(await screen.findByRole("button", { name: SORT }).then((b) => b.textContent!.trim()))
      await screen.findByRole("button", { name: "Put them in one course" })
      rerender(<StudyUploader courses={[{ id: "t1", title: "Theirs", allowed: true }]} />)
      expect(cards()).toEqual([
        ["ACL rehab", "ACL 1.pdf", "ACL 2.pdf"],
        ["Not in a course yet", "neck part 2.pdf", "scan 4.pdf"],
      ])
      await move("scan 4.pdf", "Theirs")
      expect(cards()[1]).toEqual(["Theirs", "scan 4.pdf"])
    })

    it("asks again if he may keep a copy when files go to a course that he did not say it for", async () => {
      await sorted([[...SAID, { title: "ACL rehab", items: [3] }]])
      const box = () => screen.getByRole("checkbox")
      tick()
      expect(box().getAttribute("aria-checked")).toBe("true")
      // One that he said it for before, and one that it was ticked for.
      await move("scan 4.pdf", "Nuances of the Neck")
      await move("scan 4.pdf", "ACL rehab")
      nameIt("ACL")
      expect(box().getAttribute("aria-checked")).toBe("true")
      await move("scan 4.pdf", "Shoulder")
      expect(box().getAttribute("aria-checked")).toBe("false")
      expect(off()).toBe(true)
    })

    it("asks again after one course became several, or several one", async () => {
      stubFetch({ sorts: [SAID] })
      await chosen()
      tick()
      press(SORT)
      await screen.findByRole("button", { name: "Put them in one course" })
      expect(screen.getByRole("checkbox").getAttribute("aria-checked")).toBe("false")
      tick()
      press("Put them in one course")
      expect(screen.getByRole("checkbox").getAttribute("aria-checked")).toBe("false")
    })

    it("says what it does and what came of it, and leaves a keyboard at the result", async () => {
      const said = () => screen.getAllByRole("status").map((s) => s.textContent)
      stubFetch({ sorts: [SAID] })
      await chosen()
      press(SORT)
      expect(said()).toContain("Looking at the file names…")
      await waitFor(() => expect(said()).toContain("3 files sorted, 1 left for you."))
      await waitFor(() => expect(document.activeElement?.textContent).toMatch(/^Each file goes to the course/))
      press("Put them in one course")
      await waitFor(() => expect(document.activeElement).toBe(screen.getByLabelText("Course name")))
    })

    it("can be one course after all, with the name he gave it", async () => {
      stubFetch({ sorts: [SAID] })
      await chosen()
      fireEvent.change(screen.getByLabelText("Course name"), { target: { value: "Mixed" } })
      press(SORT)
      press((await screen.findByRole("button", { name: "Put them in one course" })).textContent!)
      expect((screen.getByLabelText("Course name") as HTMLInputElement).value).toBe("Mixed")
      expect(screen.queryByText("Not in a course yet")).toBeNull()
    })

    it("a file that is added later is in no course yet", async () => {
      await sorted()
      pick([file("late.pdf")], "Files to add")
      await waitFor(() => expect(cards().at(-1)).toEqual(["Not in a course yet", "scan 4.pdf", "late.pdf"]))
    })

    it("is not offered for a folder, which is a course, nor on the page of a course", async () => {
      stubFetch()
      const { unmount } = render(<StudyUploader courses={COURSES} />)
      pick([file("Course/Week 1/a.pdf")])
      await screen.findByText("Week 1")
      expect(screen.queryByRole("button", { name: /^Suggest/ })).toBeNull()
      unmount()
      render(<StudyUploader courseId="c9" />)
      pick([file("a.pdf"), file("b.pdf")], "Files to add")
      await screen.findByText("2 files")
      expect(screen.queryByRole("button", { name: /^Suggest/ })).toBeNull()
    })
  })
})
