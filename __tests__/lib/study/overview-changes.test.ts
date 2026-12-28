// @vitest-environment node
import { describe, it, expect } from "vitest"
import { overviewChanges } from "@/lib/study/overview-changes"
import { groupPassages } from "@/lib/study/overview-plan"

type File = Parameters<typeof groupPassages>[0]["files"][number]
const file = (id: string, module_id: string | null, extra: Partial<File> = {}): File => ({
  id,
  module_id,
  lesson_id: null,
  original_name: `${id}.pdf`,
  status: "ready",
  ...extra,
})
const COURSE = {
  modules: [
    { id: "m1", title: "Warm up", position: 0 },
    { id: "m2", title: "Shoulder", position: 1 },
    { id: "m3", title: "Knee", position: 2 },
  ],
  lessons: [
    { id: "l1", position: 0 },
    { id: "l2", position: 1 },
  ],
  files: [file("f1", "m1"), file("f2", "m1"), file("f3", "m2"), file("f4", "m2")],
}
type Course = typeof COURSE
/** Every file there is has two passages, whether it is ready or not: a file read again can still hold its old ones. */
const partsOf = (course: Course) =>
  groupPassages(
    course,
    course.files.flatMap((f) => [0, 1].map((position) => ({ id: `${f.id}-${position}`, file_id: f.id, position }))),
  )
/** What has changed in `now`, after an overview of `then`. */
function changes(now: Partial<Course>, then: Partial<Course> = {}) {
  const made = { ...COURSE, ...then }
  const course = { ...COURSE, ...now }
  const written = partsOf(made).map((p) => ({
    ...p,
    title: made.modules.find((m) => m.id === p.module_id)?.title ?? "Other files",
  }))
  return overviewChanges(written, partsOf(course), course.modules, "Knee rehab").map((c) => [c.change, c.title])
}
const { modules, files } = COURSE
const put = (id: string, patch: Partial<File>) => files.map((f) => (f.id === id ? { ...f, ...patch } : f))

describe("overviewChanges", () => {
  it("nothing changed: nothing", () => {
    expect(changes({})).toEqual([])
  })

  it("a file added to a module, or removed from it, changes that module only", () => {
    expect(changes({ files: [...files, file("f5", "m2")] })).toEqual([["changed", "Shoulder"]])
    expect(changes({ files: files.filter((f) => f.id !== "f1") })).toEqual([["changed", "Warm up"]])
  })

  it("a file moved to another module changes both", () => {
    expect(changes({ files: put("f2", { module_id: "m2" }) })).toEqual([
      ["changed", "Warm up"],
      ["changed", "Shoulder"],
    ])
  })

  it("a module with its first file is new", () => {
    expect(changes({ files: [...files, file("f5", "m3")] })).toEqual([["new", "Knee"]])
  })

  it("a module with nothing left to read is gone, and so is a deleted one", () => {
    const left = files.filter((f) => f.module_id !== "m2")
    expect(changes({ files: left })).toEqual([["gone", "Shoulder"]])
    expect(changes({ files: left, modules: modules.filter((m) => m.id !== "m2") })).toEqual([["gone", "Shoulder"]])
  })

  it("a rename, or another order of the modules, is no change", () => {
    expect(changes({ modules: modules.map((m) => ({ ...m, title: `${m.title} 2`, position: -m.position })) })).toEqual(
      [],
    )
  })

  it("a renamed module that did change goes by its name now, even with nothing left in it", () => {
    const renamed = modules.map((m) => ({ ...m, title: `${m.title} 2` }))
    expect(changes({ modules: renamed, files: files.filter((f) => f.id !== "f1" && f.module_id !== "m2") })).toEqual([
      ["changed", "Warm up 2"],
      ["gone", "Shoulder 2"],
    ])
  })

  it("files in no module count as one part", () => {
    const loose = [...files, file("f5", null)]
    expect(changes({ files: loose })).toEqual([["new", "Other files"]])
    expect(changes({ files: [...loose, file("f6", null)] }, { files: loose })).toEqual([["changed", "Other files"]])
    expect(changes({}, { files: loose })).toEqual([["gone", "Other files"]])
  })

  it("in a course with no modules, its files go by the course's name", () => {
    const loose = { modules: [], files: [file("f1", null)] }
    const more = { modules: [], files: [...loose.files, file("f2", null)] }
    expect(changes(more, loose)).toEqual([["changed", "Knee rehab"]])
    expect(changes({ modules: [], files: [] }, loose)).toEqual([["gone", "Knee rehab"]])
  })

  it("files not read when it was made, and read now, show their modules; still unread ones do not", () => {
    const unread = [...files, file("f5", "m2", { status: "processing" }), file("f6", "m3", { status: "uploaded" })]
    expect(changes({ files: unread })).toEqual([])
    expect(changes({ files: unread.map((f) => ({ ...f, status: "ready" as const })) }, { files: unread })).toEqual([
      ["changed", "Shoulder"],
      ["new", "Knee"],
    ])
  })

  it("another reading order inside a module changes it", () => {
    const inLessons = files.map((f) => ({ ...f, lesson_id: { f1: "l1", f2: "l2" }[f.id] ?? null }))
    const swapped = COURSE.lessons.map((l) => ({ ...l, position: -l.position }))
    expect(changes({ files: inLessons })).toEqual([])
    expect(changes({ files: inLessons, lessons: swapped })).toEqual([["changed", "Warm up"]])
  })
})
