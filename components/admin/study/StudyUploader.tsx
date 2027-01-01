"use client"

// components/admin/study/StudyUploader.tsx — drop a course folder (or files, or a Loom link), see the plan, then send it.
// Folder = course, sub-folder = module, file goes straight into its module (lib/study/folder-map.ts decides). Nothing is sent until the
// owner has ticked the "allowed to keep a copy" box, once for a course. With `courseId` everything goes into that course
// instead: no course is made, and a dropped folder's sub-folders become modules of it. Files that came without a folder
// are one course that he names, or he lets Study say which course each is from and changes what he likes (ArrangeBoard).
import { useEffect, useMemo, useRef, useState } from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import {
  CheckCircle2,
  Clock,
  ExternalLink,
  File as FileIcon,
  FileText,
  FolderUp,
  Image as ImageIcon,
  Loader2,
  Plus,
  Sparkles,
  TriangleAlert,
  Upload,
  Video,
  XCircle,
} from "lucide-react"
import { ArrangeBoard, focusSoon, TakeOffButton } from "@/components/admin/study/ArrangeBoard"
import { useNextRow } from "@/components/admin/study/next-row"
import { Button } from "@/components/ui/button"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { uploadToSignedUrl } from "@/lib/firebase-client-upload"
import {
  STUDY_API as BASE,
  studyApi as api,
  messageOf,
  refreshAfter,
  statusOf,
} from "@/components/admin/study/study-api"
import { TAP } from "@/components/admin/study/WriteUpPanel"
import { looseIn, withoutGroup, withSuggestion, type Board, type Suggestion } from "@/lib/study/board"
import { classifyStudyFile } from "@/lib/study/file-kinds"
import { readVideoSeconds, retryWhileDown, uploadResumable } from "@/lib/study/video-upload"
import {
  isLoomUrl,
  NOT_LOOM_LINK,
  parseWebloc,
  planStudyUpload,
  type PlannedCourse,
  type PlannedItem,
} from "@/lib/study/folder-map"
import { fileKey, type OwnFiles } from "@/lib/study/own-files"
import { titleKey } from "@/lib/study/topics"
import { cn } from "@/lib/utils"

const AT_A_TIME = 3
const NOT_CONFIRMED = "Your file is uploaded, but we couldn't finish adding it. Press Try again."
const READ_NOT_STARTED = "Your files are added, but reading didn't start. Open the course and press Read files."
/** Answers to a confirm that are about the file itself: it is too big, gone, or never arrived. */
const REFUSED = [400, 404, 409]
const LOOM_PATH = /^Loom link (\d+)\.webloc$/
const loomPath = (i: number) => `Loom link ${i + 1}.webloc`

type Picked = { path: string; file: File }
type Row = { status: "waiting" | "uploading" | "done" | "failed"; percent: number; error?: string }
type Task = {
  key: string
  name: string
  size?: number
  item: PlannedItem
  title?: string
  course: number
  module?: number
}
type Ids = { courseId: string; moduleId?: string }
/** A course that files go to. One he has already comes with its id. `hisName`: a new one, that he can call what he likes. */
type Target = PlannedCourse & { id?: string; allowed?: boolean; hisName?: boolean }
const BOARD_WORDS = { group: "course", none: "Not in a course yet" }
const SORTED = "study-sorted"

/**
 * The whole name, wrapped, at every width: cut to one line, a long Loom name lost its end and hovering showed nothing
 * more (audit L4). On a phone it takes the line beside the icon (1rem and a 0.75rem gap).
 */
export const FILE_NAME = "min-w-0 flex-1 wrap-anywhere max-sm:basis-[calc(100%-1.75rem)]"

export const KIND_ICON = { pdf: FileText, document: FileIcon, image: ImageIcon, video: Video, loom: Video }

export function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(1)} GB`
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`
const baseName = (path: string) => path.split("/").pop() ?? path
/** "2 files · 1 Loom link" */
function countOf(items: PlannedItem[]) {
  const looms = items.filter((i) => i.kind === "loom").length
  const files = items.length - looms
  return [files && plural(files, "file"), looms && plural(looms, "Loom link")].filter(Boolean).join(" · ")
}
const keyOf = (item: PlannedItem) =>
  fileKey(item.kind === "loom" ? item : { name: baseName(item.path), size: item.size })
const loomTitle = (path: string) =>
  baseName(path)
    .replace(/\.[^.]*$/, "")
    .slice(0, 200)

// A dropped folder gives no webkitRelativePath, so the folders are walked by hand. webkitGetAsEntry has to be
// called before the first await: the browser empties the DataTransfer once the drop handler returns.
async function collectDropped(dt: DataTransfer): Promise<Picked[]> {
  const entries = Array.from(dt.items ?? [])
    .map((i) => i.webkitGetAsEntry?.())
    .filter((e): e is FileSystemEntry => !!e)
  if (entries.length === 0) {
    return Array.from(dt.files).map((file) => ({ path: file.webkitRelativePath || file.name, file }))
  }
  const walk = async (entry: FileSystemEntry): Promise<Picked[]> => {
    if (entry.isFile) {
      return new Promise((resolve) =>
        (entry as FileSystemFileEntry).file(
          (file) => resolve([{ path: entry.fullPath.replace(/^\//, ""), file }]),
          () => resolve([]),
        ),
      )
    }
    const reader = (entry as FileSystemDirectoryEntry).createReader()
    const children: FileSystemEntry[] = []
    // readEntries hands back at most ~100 at a time; keep asking until it answers with none.
    for (;;) {
      const batch = await new Promise<FileSystemEntry[]>((resolve) => reader.readEntries(resolve, () => resolve([])))
      if (batch.length === 0) break
      children.push(...batch)
    }
    return (await Promise.all(children.map(walk))).flat()
  }
  return (await Promise.all(entries.map(walk))).flat()
}

export function StudyUploader({
  courseId,
  courses = [],
  own = {},
  saidAllowed = false,
}: {
  courseId?: string
  /** The ones he has, that a loose file can go to. `allowed`: he has ticked the box for it before. */
  courses?: { id: string; title: string; allowed: boolean }[]
  /** The files he has: he is told before he adds one of them again. */
  own?: OwnFiles
  /** He has ticked the box for this course before: it is not asked again, and the day he did stays as it is. */
  saidAllowed?: boolean
} = {}) {
  const router = useRouter()
  const filesInput = useRef<HTMLInputElement>(null)
  const folderInput = useRef<HTMLInputElement>(null)
  const chooseFiles = useRef<HTMLButtonElement>(null)
  const toNextRow = useNextRow(chooseFiles)
  const [files, setFiles] = useState<Map<string, File>>(new Map())
  const [weblocs, setWeblocs] = useState<Map<string, string>>(new Map())
  const [lengths, setLengths] = useState<Map<string, number | null>>(new Map())
  const [checking, setChecking] = useState(0)
  /** Empty for one that he took off: the links after it are known by their place (loomPath). */
  const [loomLinks, setLoomLinks] = useState<string[]>([])
  /** What Loom calls each video that he pasted, by its link. */
  const [loomTitles, setLoomTitles] = useState<Map<string, string>>(new Map())
  const [loomText, setLoomText] = useState("")
  const [loomError, setLoomError] = useState("")
  const [courseName, setCourseName] = useState("")
  /** The loose files in more than one course. Null while they are all one course. */
  const [kept, setBoard] = useState<Board | null>(null)
  // The files of a course that is not there any more, as when he goes to another business, are in none again.
  const gone = kept?.groups.filter((g) => g.named && !courses.some((c) => c.id === g.id)) ?? []
  const board = kept && gone.reduce((b, g) => withoutGroup(b, g.id), kept)
  const [sorting, setSorting] = useState(false)
  const [sorted, setSorted] = useState("")
  const [sortProblem, setSortProblem] = useState("")
  const [allowed, setAllowed] = useState(false)
  const [dragging, setDragging] = useState(false)
  const [rows, setRows] = useState<Record<string, Row> | null>(null)
  const [running, setRunning] = useState(false)
  const tasks = useRef<Map<string, Task>>(new Map())
  const memo = useRef<Map<string, Promise<string>>>(new Map())
  // Big files that are fully uploaded but not confirmed, by task: Try again only confirms them.
  const uploaded = useRef<Map<string, string>>(new Map())
  // The files and plan a run started with. Retrying reads these, not the live picker state.
  const run = useRef<{ files: Map<string, File>; courses: Target[] } | null>(null)

  // Closing the tab mid-upload leaves a file that never finishes ("Upload stopped" on the course page): ask first.
  const uploading = rows !== null && Object.values(rows).some((r) => r.status === "uploading")
  useEffect(() => {
    if (!uploading) return
    const stay = (e: BeforeUnloadEvent) => {
      e.preventDefault()
      e.returnValue = "" // older browsers ask only when this is set
    }
    window.addEventListener("beforeunload", stay)
    return () => window.removeEventListener("beforeunload", stay)
  }, [uploading])

  const plan = useMemo(() => {
    const entries = [
      ...[...files].map(([path, f]) => ({ path, size: f.size, type: f.type, seconds: lengths.get(path) })),
      // A pasted link goes through the same checks as a .webloc file by taking a made-up file name.
      ...loomLinks.flatMap((url, i) => (url ? [{ path: loomPath(i), size: 1 }] : [])),
    ]
    return planStudyUpload(entries, (path) => {
      const m = LOOM_PATH.exec(path)
      return m ? (loomLinks[Number(m[1]) - 1] ?? null) : parseWebloc(weblocs.get(path) ?? "")
    })
  }, [files, weblocs, lengths, loomLinks])

  /** A link that he pasted has no name of its own: Loom's title for it, and the link until that is here. */
  const nameOf = (item: PlannedItem) =>
    item.kind === "file"
      ? baseName(item.path)
      : LOOM_PATH.test(item.path)
        ? (loomTitles.get(item.url) ?? item.url)
        : loomTitle(item.path)
  const itemName = (item: PlannedItem) => (item.kind === "loom" ? `Loom link: ${nameOf(item)}` : nameOf(item))

  const planned = plan.courses.flatMap((c) => [...c.modules.flatMap((m) => m.items), ...c.loose])
  /** Said of one that he has. Not a refusal: he may want it in two courses. */
  const haveIt = (item: PlannedItem) => {
    const course = own[keyOf(item)]
    return course && `You already have this in "${course}".`
  }
  const doubles = planned.filter(haveIt)
  const firstOf = new Map([...planned].reverse().map((item) => [keyOf(item), item]))
  const under = (item: PlannedItem) =>
    haveIt(item) || (firstOf.get(keyOf(item)) !== item ? "This is on your list twice." : undefined)

  const loose = (!courseId && plan.courses.find((c) => c.title === "")?.loose) || []
  const looseItems = loose.map((item) => ({ id: item.path, name: itemName(item), under: under(item) }))
  const targets: Target[] = plan.courses.flatMap((c): Target[] => {
    if (courseId) return [{ ...c, title: "this course", id: courseId, allowed: saidAllowed }]
    if (c.title) return [c]
    if (!board) return [{ ...c, title: courseName.trim().slice(0, 200), hisName: true }]
    return board.groups
      .map((g) => ({
        ...courses.find((own) => own.id === g.id),
        hisName: !g.named,
        title: g.title.trim(),
        modules: [],
        loose: loose.filter((item) => board.place[item.path] === g.id),
      }))
      .filter((t) => t.loose.length > 0)
  })
  // Each new course is made anew: two of one name would be two courses, each with some of the files.
  const clash = targets.map(sameName).find(Boolean)
  const unsorted = board ? looseIn(board, looseItems) : []
  const allAllowed = targets.length > 0 && targets.every((t) => t.allowed)
  const busy = sorting || checking > 0
  const noName = targets.some((t) => t.title === "")
  const pasted = loomText.trim()
  // Without this, Upload left out a link that he had not added yet. One that Add would refuse does not stop him.
  const notAdded = isLoomUrl(pasted) && !firstOf.has(fileKey({ url: pasted })) && 'press "Add" next to the Loom link'
  /** What he still has to do. It is said under Upload: when the button was only grey, he could not see why. */
  const left = planned.length
    ? [
        notAdded,
        unsorted.length > 0 && `move ${plural(unsorted.length, "file")} to a course`,
        board
          ? (noName || clash) && "give each course its own name"
          : clash
            ? "change the name"
            : noName && "give the course a name",
        // Not before every file has its course: that decides if the box is asked, and a move can empty it (show).
        unsorted.length === 0 && !allAllowed && !allowed && "tick the box",
      ].filter((step) => typeof step === "string")
    : [notAdded || "add a file, a folder or a Loom link"]
  const canUpload = !running && !busy && left.length === 0

  function sameName(t: Target) {
    if (!t.hisName || !t.title) return
    const same = (o: { title: string }) => o !== t && titleKey(o.title) === titleKey(t.title)
    const has = courses.find(same)
    if (has)
      return `You already have a course called "${has.title}". ${
        board
          ? "Move the files to it, or change the name here."
          : "Change the name here, or open that course and add the files there."
      }`
    const other = targets.find(same)
    if (!other) return
    // A folder's name can't be changed here, and without the board nothing can be moved.
    return board
      ? `Two courses here are called "${t.title}". Move the files into one of them, or change a name.`
      : `A folder on this list is called "${other.title}" too. Change the name you typed.`
  }

  /** He may keep a copy of the courses that he ticked the box for. With files in another one, it is asked again. */
  function show(next: Board | null) {
    const asked = (b: Board | null) =>
      b ? looseItems.map((i) => b.place[i.id]).filter((id) => id && !courses.find((c) => c.id === id)?.allowed) : [""]
    const before = asked(board)
    if (asked(next).some((id) => !before.includes(id))) setAllowed(false)
    setBoard(next)
  }

  /** Asks which course each loose file is from. When it can't be said, he gets the board all the same. */
  async function sort() {
    const now = board ?? { groups: [], place: {} }
    const own = courses.map(({ id, title }) => ({ id, title, named: true }))
    const others = own.filter((c) => !now.groups.some((g) => g.id === c.id))
    const all = { ...now, groups: [...now.groups, ...others] }
    const asked = looseIn(now, looseItems)
    setSorting(true)
    setSortProblem("")
    setSorted("")
    try {
      const said = await api<Suggestion>(`${BASE}/organize/suggest`, "POST", {
        kind: "upload",
        groups: all.groups.map((g) => g.title.trim()).filter(Boolean),
        items: asked.map((i) => i.name),
      })
      const ids = asked.map((i) => i.id)
      const next = withSuggestion(all, ids, said, false)
      const used = new Set(Object.values(next.place))
      show({ ...next, groups: next.groups.filter((g) => used.has(g.id) || now.groups.includes(g)) })
      const left = ids.filter((id) => !next.place[id]).length
      setSorted(
        left === ids.length
          ? "Study found no course for them. You can move them yourself."
          : `${plural(ids.length - left, "file")} sorted${left ? `, ${left} left for you` : ""}.`,
      )
    } catch (err) {
      setSortProblem(messageOf(err))
      show(now)
    } finally {
      setSorting(false)
      // The button he pressed may be gone.
      focusSoon(SORTED, { preventScroll: true })
    }
  }

  async function addPicked(picked: Picked[]) {
    const texts = await Promise.all(
      picked.map(async ({ path, file }) =>
        path.toLowerCase().endsWith(".webloc") ? ([path, await file.text()] as const) : null,
      ),
    )
    // Each video's length is read before it joins the list, so one over 4 hours is refused before anything is sent.
    const seconds = new Map<string, number | null>()
    const videos = picked.filter(({ path }) => {
      const kind = classifyStudyFile(path)
      return kind.ok && kind.kind === "video"
    })
    if (videos.length) {
      setChecking((n) => n + 1)
      // One at a time: a browser only allows so many open videos.
      for (const { path, file } of videos) seconds.set(path, await readVideoSeconds(file).catch(() => null))
      setChecking((n) => n - 1)
    }
    setLengths((prev) => new Map([...prev, ...seconds]))
    setFiles((prev) => new Map([...prev, ...picked.map(({ path, file }) => [path, file] as const)]))
    setWeblocs((prev) => new Map([...prev, ...texts.filter((t) => !!t)]))
  }

  function addLoom() {
    const url = loomText.trim()
    if (!url) return
    if (!isLoomUrl(url)) return setLoomError(NOT_LOOM_LINK)
    if (firstOf.has(fileKey({ url }))) return setLoomError("That Loom is on your list already.")
    setLoomError("")
    setLoomLinks((prev) => [...prev, url])
    setLoomText("")
    // Only so that he sees which video it is. Without a title the link itself is shown.
    api<{ title: string | null }>(`${BASE}/files/loom-title`, "POST", { source_url: url }).then(
      ({ title }) => title && setLoomTitles((prev) => new Map([...prev, [url, title]])),
      () => {},
    )
  }

  function takeOff(items: PlannedItem[], pressed: HTMLButtonElement) {
    toNextRow(pressed)
    setLoomError("") // it may say that the one he takes off is on the list
    // With none left, the name and the tick were about files that are gone.
    if (items.length === planned.length) return startOver()
    const gone = new Set(items.map((item) => item.path))
    setFiles((prev) => new Map([...prev].filter(([path]) => !gone.has(path))))
    setLoomLinks((prev) => prev.map((url, i) => (gone.has(loomPath(i)) ? "" : url)))
  }

  function chosen(input: HTMLInputElement) {
    const picked = Array.from(input.files ?? []).map((file) => ({ path: file.webkitRelativePath || file.name, file }))
    input.value = ""
    void addPicked(picked)
  }

  const setRow = (key: string, row: Partial<Row>) =>
    setRows((prev) => (prev ? { ...prev, [key]: { ...prev[key], ...row } } : prev))

  // Each parent is made once and its id remembered, so retrying a file never makes a second course or module.
  function once(key: string, create: () => Promise<string>): Promise<string> {
    let p = memo.current.get(key)
    if (!p) {
      p = create()
      memo.current.set(key, p)
      p.catch(() => memo.current.delete(key))
    }
    return p
  }

  async function prepare(t: Task): Promise<Ids> {
    const course = run.current!.courses[t.course]
    const courseId = await once(`c${t.course}`, async () => {
      if (course.id) return course.id
      const created = await api<{ course: { id: string } }>(`${BASE}/courses`, "POST", {
        title: course.title,
        body_areas: [],
      })
      return created.course.id
    })
    if (!course.allowed) {
      await once(`t${t.course}`, async () => {
        await api(`${BASE}/courses/${courseId}`, "PATCH", { terms_ok: true })
        return courseId
      })
    }
    if (t.module === undefined) return { courseId }
    const moduleId = await once(`m${t.course}.${t.module}`, async () => {
      const created = await api<{ module: { id: string } }>(`${BASE}/courses/${courseId}/modules`, "POST", {
        title: course.modules[t.module!].title,
      })
      return created.module.id
    })
    return { courseId, moduleId }
  }

  const confirm = (fileId: string) => api(`${BASE}/files/${fileId}`, "PATCH", { status: "uploaded" })
  // Remove the half-made file so a retry does not leave a second, stuck one behind.
  const discard = (fileId: string) => fetch(`${BASE}/files/${fileId}`, { method: "DELETE" }).catch(() => {})

  // All of a big file is in by now. Only an answer about the file itself may throw it away; a server that is down, or
  // a session that ran out during a long upload, keeps it for Try again.
  async function confirmBig(key: string, fileId: string) {
    uploaded.current.set(key, fileId)
    try {
      await retryWhileDown(() => confirm(fileId))
    } catch (err) {
      if (!REFUSED.includes(statusOf(err) ?? 0)) throw new Error(NOT_CONFIRMED)
      uploaded.current.delete(key)
      await discard(fileId)
      throw err
    }
    uploaded.current.delete(key)
  }

  async function send(t: Task, ids: Ids) {
    const waiting = uploaded.current.get(t.key)
    if (waiting) return confirmBig(t.key, waiting)
    const where = { course_id: ids.courseId, module_id: ids.moduleId }
    if (t.item.kind === "loom") {
      await api(`${BASE}/files/upload-url`, "POST", {
        ...where,
        kind: "loom",
        source_url: t.item.url,
        title: t.title,
      })
      return
    }
    const original = run.current!.files.get(t.item.path)!
    // The signed address only accepts the content type it was made for, and uploadToSignedUrl sends file.type, so
    // a file the browser could not type (.md) is given one that both sides agree on.
    const typed = original.type ? original : new File([original], original.name, { type: "application/octet-stream" })
    const started = await api<{ file: { id: string }; uploadUrl: string; resumable?: boolean }>(
      `${BASE}/files/upload-url`,
      "POST",
      { ...where, filename: typed.name, content_type: typed.type, size_bytes: typed.size },
    )
    const fileId = started.file.id
    const onProgress = (e: { percent: number }) => setRow(t.key, { percent: e.percent })
    try {
      setRow(t.key, { status: "uploading", percent: 0 })
      if (started.resumable) {
        await uploadResumable(started.uploadUrl, typed, onProgress)
      } else {
        try {
          await uploadToSignedUrl(started.uploadUrl, typed, onProgress)
        } catch {
          throw new Error("The upload didn't finish. Try again.")
        }
        await confirm(fileId)
      }
    } catch (err) {
      await discard(fileId)
      throw err
    }
    if (started.resumable) await confirmBig(t.key, fileId)
  }

  async function runTask(t: Task, ids?: Ids): Promise<boolean> {
    setRow(t.key, { status: "waiting", percent: 0, error: undefined })
    try {
      await send(t, ids ?? (await prepare(t)))
      setRow(t.key, { status: "done", percent: 100 })
      return true
    } catch (err) {
      setRow(t.key, { status: "failed", error: messageOf(err) })
      return false
    }
  }

  async function start() {
    const list: Task[] = []
    run.current = { files, courses: targets }
    targets.forEach((c, ci) => {
      c.modules.forEach((m, mi) =>
        m.items.forEach((item, ii) =>
          list.push({
            key: `${ci}.${mi}.${ii}`,
            name: itemName(item),
            size: item.kind === "file" ? item.size : undefined,
            item,
            title: loomTitle(item.path),
            course: ci,
            module: mi,
          }),
        ),
      )
      c.loose.forEach((item, i) =>
        list.push({
          key: `${ci}.loose.${i}`,
          name: itemName(item),
          size: item.kind === "file" ? item.size : undefined,
          item,
          course: ci,
        }),
      )
    })
    tasks.current = new Map(list.map((t) => [t.key, t]))
    memo.current = new Map()
    uploaded.current = new Map()
    setRows(Object.fromEntries(list.map((t) => [t.key, { status: "waiting", percent: 0 } as Row])))
    setRunning(true)

    // Courses and modules are made one at a time, in order, so they appear in the order they were named.
    const ready: [Task, Ids][] = []
    for (const t of list) {
      try {
        ready.push([t, await prepare(t)])
      } catch (err) {
        setRow(t.key, { status: "failed", error: messageOf(err) })
      }
    }
    const done = new Map<number, number>()
    await Promise.all(
      Array.from({ length: AT_A_TIME }, async () => {
        for (let next = ready.shift(); next; next = ready.shift()) {
          if (await runTask(next[0], next[1])) done.set(next[0].course, (done.get(next[0].course) ?? 0) + 1)
        }
      }),
    )
    for (const [ci, n] of done) await added(ci, n)
    setRunning(false)
    void refreshAfter(router)
  }

  async function retry(key: string) {
    const t = tasks.current.get(key)!
    setRunning(true)
    if (await runTask(t)) await added(t.course, 1)
    setRunning(false)
    void refreshAfter(router)
  }

  /**
   * Starts reading the course's files, as its Read files button does, and says how many went up. Reading never had a
   * box to say yes in: it costs about $0.0001 a page (audit H2). The route sends no Loom without a transcript, so a course of
   * Looms starts nothing, and the toast says nothing about reading.
   */
  async function added(ci: number, n: number) {
    let reading = 0
    try {
      const id = await memo.current.get(`c${ci}`)!
      reading = (await api<{ queued: number }>(`${BASE}/courses/${id}/process`, "POST")).queued
    } catch {
      toast.error(READ_NOT_STARTED)
    }
    // The route also sends the course's older unread files, and holds back a Loom with no transcript, so the number
    // being read is said in full whenever it is not the number just added.
    const which = reading === n ? (n === 1 ? "it" : "them") : plural(reading, "file")
    const being = reading ? `. Study is reading ${which} now.` : ""
    toast.success(`${plural(n, "file")} added to ${run.current!.courses[ci].title}${being}`)
  }

  function startOver() {
    setFiles(new Map())
    setWeblocs(new Map())
    setLengths(new Map())
    setLoomLinks([])
    setCourseName("")
    setBoard(null)
    setSorted("")
    setSortProblem("")
    setAllowed(false)
    setRows(null)
  }

  if (rows) {
    const each = Object.values(rows)
    const added = each.filter((r) => r.status === "done").length
    const failed = each.filter((r) => r.status === "failed").length
    return (
      <div className="p-6">
        {/* Always on the page while the list shows: a screen reader says each change in it, not every percent. */}
        <p role="status" className="sr-only">
          {`${added} of ${plural(each.length, "file")} added.`}
          {failed > 0 && ` ${failed} failed.`}
        </p>
        <ul className="divide-y divide-border rounded-lg border border-border">
          {[...tasks.current.values()].map((t) => {
            const row = rows[t.key]
            return (
              <li key={t.key} className="flex items-center gap-3 px-4 py-3 text-sm max-sm:flex-wrap">
                <StatusIcon status={row.status} />
                <span className={`${FILE_NAME} font-medium text-primary`}>{t.name}</span>
                {t.size !== undefined && <span className="text-xs text-muted-foreground">{formatSize(t.size)}</span>}
                <span className={row.status === "failed" ? "text-error" : "text-muted-foreground"}>
                  {row.status === "waiting" && "Waiting"}
                  {row.status === "uploading" && `Uploading ${row.percent}%`}
                  {row.status === "done" && "Done"}
                  {row.status === "failed" && `Failed — ${row.error}`}
                </span>
                {row.status === "failed" && (
                  <Button
                    size="sm"
                    variant="outline"
                    className="max-md:h-11"
                    disabled={running}
                    onClick={() => void retry(t.key)}
                  >
                    Try again
                  </Button>
                )}
              </li>
            )
          })}
        </ul>
        {!running && (
          <Button className={cn(TAP, "mt-4")} variant="outline" onClick={startOver}>
            {courseId ? "Add more files" : "Add another course"}
          </Button>
        )}
      </div>
    )
  }

  const sortButton = (label: string) => (
    <Button variant="outline" className={TAP} disabled={busy} onClick={() => void sort()}>
      {sorting ? <Loader2 className="animate-spin" /> : <Sparkles />} {label}
    </Button>
  )

  return (
    <div
      className="space-y-5 p-6"
      // What is under a file that goes moves up. The second click of a double-click would be on something else: the next
      // file, Upload, or the box he ticks. Not for a menu, which is drawn elsewhere on the page.
      onClickCapture={(e) => {
        if (e.detail !== 2 || !e.currentTarget.contains(e.target as Node)) return
        e.preventDefault()
        e.stopPropagation()
      }}
    >
      <div
        onDragOver={(e) => {
          e.preventDefault()
          setDragging(true)
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault()
          setDragging(false)
          void collectDropped(e.dataTransfer).then(addPicked)
        }}
        className={`rounded-lg border-2 border-dashed p-8 text-center transition-colors ${
          dragging ? "border-primary bg-surface" : "border-border"
        }`}
      >
        <FolderUp className="mx-auto size-8 text-muted-foreground" aria-hidden="true" />
        <p className="mt-2 text-base font-semibold text-primary">Drop a course folder or files here</p>
        <p className="mt-1 text-sm text-muted-foreground">PDFs, documents, pictures, videos and Loom links.</p>
        <div className="mt-4 flex flex-wrap justify-center gap-2">
          <Button ref={chooseFiles} variant="outline" className={TAP} onClick={() => filesInput.current?.click()}>
            Choose files
          </Button>
          <Button variant="outline" className={TAP} onClick={() => folderInput.current?.click()}>
            Choose a folder
          </Button>
        </div>
        <input
          ref={filesInput}
          type="file"
          multiple
          className="hidden"
          aria-label="Files to add"
          onChange={(e) => chosen(e.target)}
        />
        <input
          ref={folderInput}
          type="file"
          multiple
          className="hidden"
          aria-label="Folder to add"
          {...{ webkitdirectory: "" }}
          onChange={(e) => chosen(e.target)}
        />
      </div>

      <div>
        <Label htmlFor="study-loom">Paste a Loom link</Label>
        <div className="mt-1.5 flex gap-2">
          <Input
            id="study-loom"
            className={TAP}
            value={loomText}
            placeholder="https://www.loom.com/share/..."
            onChange={(e) => setLoomText(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && addLoom()}
          />
          <Button variant="outline" className={TAP} onClick={addLoom}>
            <Plus /> Add
          </Button>
        </div>
        {loomError && <p className="mt-1 text-sm text-error">{loomError}</p>}
      </div>

      {/* Always on the page: a screen reader only says what changes in it. */}
      <p role="status" className={busy || sorted ? "flex items-center gap-2 text-sm text-muted-foreground" : "sr-only"}>
        {busy ? (
          <>
            <Loader2 className="size-4 animate-spin" aria-hidden="true" />
            {sorting ? "Looking at the file names…" : "Checking how long your videos are…"}
          </>
        ) : (
          sorted
        )}
      </p>

      {plan.courses.length > 0 && (
        <div data-rows="" className="space-y-3">
          {plan.courses.map((c) => {
            const items = [...c.modules.flatMap((m) => m.items), ...c.loose]
            const nameless = !courseId && c.title === ""
            const second = !courseId && courses.some((o) => titleKey(o.title) === titleKey(c.title))
            if (nameless && board) {
              return (
                <div key={c.title} className="space-y-4 rounded-lg border border-border bg-surface/50 p-4 max-sm:p-3">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <p id={SORTED} tabIndex={-1} className="max-w-xl text-sm text-muted-foreground outline-none">
                      Each file goes to the course it is under. Change a name, or move a file. Nothing is uploaded until
                      you press Upload.
                    </p>
                    <Button
                      variant="outline"
                      className={TAP}
                      disabled={sorting}
                      onClick={() => {
                        show(null)
                        setSorted("")
                        setSortProblem("")
                        focusSoon("study-course-name")
                      }}
                    >
                      Put them in one course
                    </Button>
                  </div>
                  <div inert={sorting} className={cn(sorting && "opacity-60")}>
                    <ArrangeBoard
                      board={board}
                      items={looseItems}
                      others={courses.map(({ id, title }) => ({ id, title, named: true }))}
                      words={BOARD_WORDS}
                      onChange={show}
                      onTakeOff={(path, pressed) =>
                        takeOff(
                          loose.filter((item) => item.path === path),
                          pressed,
                        )
                      }
                    />
                  </div>
                  {unsorted.length > 0 && sortButton(`Sort the ${plural(unsorted.length, "file")} not in a course yet`)}
                </div>
              )
            }
            return (
              <div key={c.title} className="rounded-lg border border-border p-4 wrap-anywhere">
                {courseId ? (
                  c.title && <p className="font-semibold text-primary">From folder {c.title}</p>
                ) : nameless ? (
                  <div className="max-w-sm">
                    <Label htmlFor="study-course-name">Course name</Label>
                    <Input
                      id="study-course-name"
                      className={cn(TAP, "mt-1.5")}
                      value={courseName}
                      placeholder="What is this course called?"
                      onChange={(e) => setCourseName(e.target.value)}
                    />
                  </div>
                ) : (
                  <p className="font-semibold text-primary">{c.title}</p>
                )}
                {/* The name of a folder can't be changed here, so this does not stop him. */}
                {second && (
                  <p className="mt-2 rounded-lg border border-warning/40 bg-warning/5 px-3 py-2 text-sm">
                    You already have a course with this name. Uploading this folder makes a second one. To add to the
                    one you have, open that course and add the files there.
                  </p>
                )}
                <p className="mt-1 text-sm text-muted-foreground">
                  {c.modules.length > 0 && `${plural(c.modules.length, "module")} · `}
                  {countOf(items)}
                </p>
                {/* A big folder scrolls in its own box, so that Upload stays near. */}
                <div className="mt-3 max-h-96 space-y-4 overflow-y-auto text-sm">
                  {[...c.modules, { title: c.modules.length ? "Not in a module" : "Files", items: c.loose }].map(
                    (m, i) =>
                      m.items.length > 0 && (
                        // Not by its place: when a module goes, the rows after it stay the same ones (useNextRow).
                        <div key={i < c.modules.length ? m.title : ""}>
                          {c.modules.length > 0 && (
                            <p className="flex justify-between gap-3">
                              <span className="min-w-0 font-medium">{m.title}</span>
                              <span className="shrink-0 text-muted-foreground">{countOf(m.items)}</span>
                            </p>
                          )}
                          <ul aria-label={m.title} className="mt-1 divide-y divide-border border-t border-border">
                            {m.items.map((item) => (
                              <PlannedRow
                                key={item.path}
                                item={item}
                                name={nameOf(item)}
                                under={under(item)}
                                disabled={sorting}
                                onTakeOff={(pressed) => takeOff([item], pressed)}
                              />
                            ))}
                          </ul>
                        </div>
                      ),
                  )}
                </div>
                {nameless && (
                  <div className="mt-4 border-t border-border pt-4">
                    {sortButton(items.length === 1 ? "Suggest a course for it" : "Suggest courses for these")}
                    <p className="mt-2 text-sm text-muted-foreground">
                      {items.length === 1
                        ? "Is it from a course you have already?"
                        : "Are they from more than one course?"}{" "}
                      Study looks at the file names and puts each file in a course, one you have or a new one.
                    </p>
                  </div>
                )}
              </div>
            )
          })}
        </div>
      )}

      {doubles.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-warning/40 bg-warning/5 p-4 text-sm">
          <p className="flex items-center gap-2">
            <TriangleAlert className="size-4 shrink-0 text-warning" aria-hidden="true" />
            {doubles.length === 1
              ? "You already have one of these. If you upload it, Study has it twice."
              : `You already have ${doubles.length} of these. If you upload them, Study has them twice.`}
          </p>
          <Button
            variant="outline"
            className={TAP}
            disabled={sorting}
            onClick={(e) => takeOff(doubles, e.currentTarget)}
          >
            {doubles.length === 1 ? "Take it off the list" : "Take them off the list"}
          </Button>
        </div>
      )}

      {/* Always on the page: a screen reader only says what changes in it. */}
      <p role="alert" className={sortProblem || clash ? "rounded-lg bg-error/10 px-4 py-3 text-sm" : "sr-only"}>
        {clash || sortProblem}
      </p>

      {plan.refused.length > 0 && (
        <div className="rounded-lg border border-warning/40 bg-warning/5 p-4">
          <p className="flex items-center gap-2 text-sm font-semibold text-primary">
            <TriangleAlert className="size-4 text-warning" aria-hidden="true" />
            {plural(plan.refused.length, "file")} can&apos;t be added
          </p>
          <ul className="mt-2 space-y-1 text-sm">
            {plan.refused.map((r) => (
              <li key={r.path} className="wrap-anywhere">
                <span className="font-medium">{baseName(r.path)}</span>
                <span className="text-muted-foreground"> — {r.reason}</span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="space-y-2">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {saidAllowed || allAllowed ? (
            <p className="text-sm text-muted-foreground">
              You said you may keep a copy of {targets.length > 1 ? "these courses" : "this course"}.
            </p>
          ) : (
            // The box is in its label, so that the whole line can be pressed.
            <Label htmlFor="study-allowed" className="max-md:min-h-11 max-md:leading-snug">
              <Checkbox id="study-allowed" checked={allowed} onCheckedChange={(v) => setAllowed(v === true)} />
              I&apos;m allowed to keep a copy of {targets.length > 1 ? "these courses" : "this course"}
            </Label>
          )}
          <Button
            className={TAP}
            disabled={!canUpload}
            aria-describedby={left.length && !busy ? "study-upload-left" : undefined}
            onClick={() => void start()}
          >
            <Upload /> Upload
          </Button>
        </div>
        {/* Under the button, so that nothing he is about to press moves when it goes. */}
        {left.length > 0 && !busy && (
          <p id="study-upload-left" className="text-sm sm:text-right">
            To upload, {new Intl.ListFormat("en").format(left)}.
          </p>
        )}
      </div>
    </div>
  )
}

/** One file or Loom that he is about to add. A Loom opens in a new tab, so that he can check it is the right video. */
function PlannedRow({
  item,
  name,
  under,
  disabled,
  onTakeOff,
}: {
  item: PlannedItem
  name: string
  /** A line under its name. */
  under?: string
  disabled: boolean
  onTakeOff: (pressed: HTMLButtonElement) => void
}) {
  const Icon = KIND_ICON[item.kind === "loom" ? "loom" : item.fileKind]
  return (
    <li className="flex items-center gap-3 py-2 max-sm:flex-wrap">
      <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
      <span className={FILE_NAME}>
        {name}
        {under && <span className="block text-xs text-muted-foreground">{under}</span>}
      </span>
      {item.kind === "loom" ? (
        <a
          href={item.url}
          target="_blank"
          rel="noopener noreferrer"
          aria-label={`Open in Loom: ${name}`}
          className="inline-flex shrink-0 items-center gap-1 underline underline-offset-2 hover:text-primary max-md:min-h-11"
        >
          <ExternalLink className="size-3.5" aria-hidden="true" /> Open in Loom
        </a>
      ) : (
        <span className="shrink-0 text-xs text-muted-foreground">{formatSize(item.size)}</span>
      )}
      <span className="max-sm:ml-auto">
        <TakeOffButton name={name} disabled={disabled} onPress={onTakeOff} />
      </span>
    </li>
  )
}

function StatusIcon({ status }: { status: Row["status"] }) {
  const cls = "size-4 shrink-0"
  if (status === "done") return <CheckCircle2 className={`${cls} text-success`} aria-hidden="true" />
  if (status === "failed") return <XCircle className={`${cls} text-error`} aria-hidden="true" />
  if (status === "uploading")
    return <Loader2 className={`${cls} animate-spin text-muted-foreground`} aria-hidden="true" />
  return <Clock className={`${cls} text-muted-foreground`} aria-hidden="true" />
}
