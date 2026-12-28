// @vitest-environment node
// What a search shows of what was found. That the passages of a file that is not ready stay out is tested through the
// route: search-route.test.ts.
import { describe, it, expect } from "vitest"
import type { StudyChunkMatch } from "@/lib/db/study-chunks"
import type { StudySource } from "@/lib/db/study-outputs"
import { excerpt, missingWords, NEAR_ENOUGH, pickResults, toCourseResults } from "@/lib/study/search"

const FAR = NEAR_ENOUGH - 0.01
const NEAR = NEAR_ENOUGH + 0.1

/** A passage on a page of its own, unless it is told otherwise. Near, and without a word of the search. */
let page = 0
const passage = (id: string, over: Partial<StudyChunkMatch> = {}) =>
  ({
    ...{ id, course_id: "c", file_id: "f", page_number: ++page, start_seconds: null },
    ...{ text: "Nothing of it here.", similarity: NEAR, score: 0.03 },
    ...over,
  }) as StudyChunkMatch
const many = (course_id: string, n: number, over: Partial<StudyChunkMatch> = {}) =>
  Array.from({ length: n }, (_, i) => passage(`${course_id}-${i}`, { course_id, file_id: `f-${course_id}`, ...over }))
const ids = (courses: StudyChunkMatch[][]) => courses.map((own) => own.map((p) => p.id))
/** Of a business with one course. */
const pick = (together: StudyChunkMatch[], words = "wing") => ids(pickResults({ together, apart: [] }, words)).flat()

describe("which passages are shown", () => {
  it("those that are near, and those that have at least half of his words, and no other", () => {
    const found = [
      passage("near"),
      passage("has it", { similarity: FAR, text: "The wing of the shoulder blade." }),
      passage("neither", { similarity: FAR }),
      passage("just near enough", { similarity: NEAR_ENOUGH }),
    ]
    // The one with his word first (S1), then the others in the order they were found in.
    expect(pick(found)).toEqual(["has it", "near", "just near enough"])
    expect(pick(found, "elbow")).toEqual(["near", "just near enough"])
    expect(pick([found[2]])).toEqual([])
    expect(pickResults({ together: [], apart: [] }, "wing")).toEqual([])
  })

  it("with the limit between what is in no course and what is half remembered, as they were measured", () => {
    expect(pick([passage("0.39", { similarity: 0.39 }), passage("0.41", { similarity: 0.41 })])).toEqual(["0.41"])
  })

  it("also one of which it is not known how near it is", () => {
    expect(pick([passage("unknown", { similarity: undefined as never })])).toEqual(["unknown"])
  })

  it.each([
    ["winging", "A wing."],
    ["winging", "Two wings."],
    ["wing", "It is WINGING!"],
    ["wings", "Scapular winging, again"],
    ["running", "Do not run."],
    ["raised", "Raising the arm"],
    ["nerves", "One nerve"],
    ["injury", "Old injuries"],
    ["presses", "Press it"],
    ["biceps", "The left bicep"],
    ["Murphy's law", "Murphy’s is on this list"],
    ["speeding", "Top speed"],
    ["where is the (wing)", "on-the-wing"],
    ["90 degrees", "Above 90 of them"],
    ["scapula", "Scapular tilt"],
    ["scapulae", "Scapular tilt"],
    ["scapular", "The scapula tilts"],
    ["scapular", "Both scapulae tilt"],
    ["humerus", "Humeral head"],
    ["humeral", "Both humeri"],
    ["ulna", "The ulnar nerve"],
    ["ulnar", "Ulnae and radii"],
    ["labrum", "Labral tears"],
    ["labral", "The labra"],
    ["thorax", "Thoracic rotation"],
    ["thoracic", "On the thorax"],
    ["spine", "Spinal flexion"],
    ["spinal", "Two spines"],
    ["radius", "Radial deviation"],
    ["radial", "The radii"],
  ])("a search for %j finds %j by its words", (words, text) => {
    expect(pick([passage("p", { similarity: FAR, text })], words)).toEqual(["p"])
  })

  it.each([
    ["only in a longer word", "cap", "The scapula and the capsule"],
    ["only in a shorter word", "capsule", "A cap"],
    ["only in a word that begins with it", "scapula", "Scapulothoracic rhythm"],
    ["only in a word that ends with it", "thoracic", "Scapulothoracic rhythm"],
    ["only a word that is spelt nearly like it", "spine", "Spin, and keep spinning"],
    ["only another bone", "ulna", "The radial head"],
    ["only small words", "how does it do that when the arm is up", "This is how the ball does that when it is not up"],
    ["only the how many of a question", "how many sets, how much rest", "Many rooms. Much of it is old."],
    ["only the s or the t after an apostrophe", "Murphy's", "It’s the T1's"],
    ["only what is left of a small word", "it doesn't burn", "This one doesn’t"],
    ["a word that looks small without its ending", "notes", "It is not here"],
    ["the ups of another exercise", "pull-ups", "Slow chin-ups"],
    ["only signs", "( + ) .*", "(a) + b.* ( + )"],
    ["another number, with its last digit once", "T11", "From C7 to T1"],
    ["another number, with its last digit twice", "T1", "From T10 to T11"],
    ["a tenth of the number", "100", "Hold it for 10 counts"],
    ["ten times the number", "10", "Above 100 of them"],
  ])("not a passage that has %s", (_what, words, text) => {
    expect(pick([passage("p", { similarity: FAR, text })], words)).toEqual([])
  })

  it.each([
    ["one of one", "wing", "A wing.", true],
    ["one of two", "elbow wing", "A wing.", true],
    ["one of three", "elbow press wing", "A wing.", false],
    ["two of three", "elbow press wing", "A wing and an elbow.", true],
    ["two of four", "elbow neck press wing", "A wing and an elbow.", true],
    ["two of five", "elbow neck press rib wing", "A wing and an elbow.", false],
    ["one of two, with small words around them", "how is the elbow after it was up on the wing", "A wing.", true],
    ["one of two, the other one said three times", "elbow, elbows and the elbow of a wing", "A wing.", true],
    ["one of three, and that one said twice", "wing, wings, elbow, press", "A wing.", false],
    ["one of three, and the passage says it three times", "elbow press wing", "Wing, wings, winging.", false],
  ])("when it is not near, by at least half of his different words: %s", (_what, words, text, shown) => {
    expect(pick([passage("far", { similarity: FAR, text })], words)).toEqual(shown ? ["far"] : [])
    expect(pick([passage("near", { text })], words)).toEqual(["near"])
  })

  it("at most 5 of a course, in the order they were found in", () => {
    const found = many("c", 7).map((p, i) => ({ ...p, similarity: NEAR + i * 0.01 }))
    expect(pick(found)).toEqual(["c-0", "c-1", "c-2", "c-3", "c-4"])
  })

  it("one for a page or a moment, and then there is room for another one", () => {
    const at = (id: string, over: object) => passage(id, { file_id: "talk", page_number: null, ...over })
    const found = [
      passage("page 4", { page_number: 4 }),
      passage("page 4 again", { page_number: 4 }),
      passage("page 4 of another file", { page_number: 4, file_id: "g" }),
      at("0:10", { start_seconds: 10.2 }),
      at("0:10 again", { start_seconds: 10.9 }),
      at("0:11", { start_seconds: 11 }),
      passage("page 5", { page_number: 5 }),
      passage("a sixth"),
    ]
    expect(pick(found)).toEqual(["page 4", "page 4 of another file", "0:10", "0:11", "page 5"])
  })

  it("every part of a document, which has no pages", () => {
    const part = (id: string) => passage(id, { file_id: "notes.docx", page_number: null })
    expect(pick([part("one"), part("two")])).toEqual(["one", "two"])
  })

  it("a small course too, which a big one kept out of the search over both", () => {
    const [big, small] = [many("big", 80), many("small", 2)]
    const shown = ids(pickResults({ together: big, apart: [small, big] }, "wing"))
    expect(shown).toEqual([
      ["big-0", "big-1", "big-2", "big-3", "big-4"],
      ["small-0", "small-1"],
    ])
  })

  it("of each course by its own list, and no course of which nothing is shown", () => {
    const [a, b, far] = [many("a", 3), many("b", 2), many("far", 2, { similarity: FAR })]
    // Over all of them the order within a course can be another one.
    const together = [...far, b[0], a[2], a[0], a[1], b[1]]
    expect(ids(pickResults({ together, apart: [a, b, far] }, "wing"))).toEqual([
      ["b-0", "b-1"],
      ["a-0", "a-1", "a-2"],
    ])
  })
})

// S1: "zebra stripes" showed 3 places in 2 courses, each with only "stripes" in it, above any with both.
describe("a passage with every word of his", () => {
  const BOTH = "Zebra stripes on the slide."
  const ONE = "Stripes on the slide."

  it("comes first in its course, before the five-a-course limit can keep it out", () => {
    const found = [...many("c", 6, { text: ONE }), passage("both", { text: BOTH, similarity: FAR })]
    expect(pick(found, "zebra stripes")).toEqual(["both", "c-0", "c-1", "c-2", "c-3"])
  })

  it("is the one shown for its page, over one with fewer of his words found before it", () => {
    const one = passage("one", { text: ONE, page_number: 1 })
    const both = passage("both", { text: BOTH, page_number: 1 })
    expect(pick([one, both], "zebra stripes")).toEqual(["both"])
  })

  it("puts its course first, whatever the order of the search over all", () => {
    const partial = many("partial", 1, { text: ONE })
    const whole = many("whole", 1, { text: BOTH, similarity: FAR })
    const found = { together: [...partial, ...whole], apart: [partial, whole] }
    expect(pickResults(found, "zebra stripes").map((own) => own[0].course_id)).toEqual(["whole", "partial"])
  })

  it("changes nothing when no passage has them all, or none of his words count", () => {
    const found = [passage("near"), passage("one", { text: ONE, similarity: FAR })]
    expect(pick(found, "zebra stripes")).toEqual(["near", "one"])
    expect(pick([passage("a"), passage("b", { text: BOTH })], "the")).toEqual(["a", "b"])
  })
})

describe("the words a result does not have", () => {
  it("are his, as he typed them, once each, without the small ones", () => {
    expect(missingWords("Stripes on the slide.", "The Zebra stripes zebra")).toEqual(["Zebra"])
    expect(missingWords("A zebra in stripes.", "zebra stripes")).toEqual([])
    // Found by meaning only: none of his words are in it.
    expect(missingWords("The shoulder blade.", "shoudler")).toEqual(["shoudler"])
    expect(missingWords("Anything.", "the")).toEqual([])
  })

  it("count a word with another ending as there, as the marking does", () => {
    expect(missingWords("She wings it.", "wing")).toEqual([])
  })
})

describe("the order of the courses", () => {
  it("is by their best passage in the search over all, and then by how near they are", () => {
    const first = many("first", 1, { similarity: NEAR })
    const second = many("second", 1, { similarity: 0.9 })
    const nearest = many("nearest", 2, { similarity: NEAR + 0.2 })
    const less = many("less", 2, { similarity: NEAR + 0.1 })
    const found = { together: [...first, ...second], apart: [less, second, nearest, first] }
    expect(pickResults(found, "wing").map((own) => own[0].course_id)).toEqual(["first", "second", "nearest", "less"])
  })

  it("does not count a passage that is not shown", () => {
    const a = [passage("a far", { course_id: "a", similarity: FAR }), passage("a near", { course_id: "a" })]
    const b = many("b", 1)
    const found = { together: [a[0], b[0], a[1]], apart: [a, b] }
    expect(ids(pickResults(found, "wing"))).toEqual([["b-0"], ["a near"]])
  })
})

describe("the words of a result", () => {
  /** As he reads it, with [his words] marked. */
  const read = (text: string, words: string) =>
    excerpt(text, words)
      .map((part) => (part.marked ? `[${part.text}]` : part.text))
      .join("")
  const filler = (n: number) => Array.from({ length: n }, (_, i) => `filler${i}`).join(" ")

  it("are all of a short text, on one line, with his words marked", () => {
    expect(read("Scapular winging\n\n• The WING lifts,\n  wings-first", "wings of the scapula")).toBe(
      "[Scapular] [winging] • The [WING] lifts, [wings]-first",
    )
  })

  it("mark nothing in a small word or inside another word", () => {
    expect(read("The cap of the scapula is not a capsule. Note it.", "the cap of notes")).toBe(
      "The [cap] of the scapula is not a capsule. [Note] it.",
    )
  })

  it("are the place where most of his different words are, cut between words", () => {
    const text = `press press press ${filler(60)} then press the neck lightly ${filler(60)} neck`
    const said = read(text, "how hard to press the neck")
    expect(said).toContain("then [press] the [neck] lightly")
    expect(said).toMatch(/^…filler\d+ .* filler\d+…$/)
    const plain = said.replace(/[[\]…]/g, "")
    expect(` ${text} `).toContain(` ${plain} `)
    expect(plain.length).toBeGreaterThan(200)
    expect(plain.length).toBeLessThan(270)
    // With as much before it as after it.
    expect(Math.abs(plain.indexOf("press") - (plain.length - plain.indexOf("lightly")))).toBeLessThan(40)
  })

  it("are the beginning when none of his words is in it, or when they are there", () => {
    expect(read(`Start here ${filler(60)}`, "wing")).toMatch(/^Start here filler0 .* filler\d+…$/)
    expect(read(`A wing ${filler(60)}`, "wing")).toMatch(/^A \[wing\] filler0 .* filler\d+…$/)
  })

  it("are the first of two places that are as good", () => {
    expect(read(`${filler(60)} one wing ${filler(60)} two wings ${filler(60)}`, "wing")).toContain("one [wing]")
  })

  it("are the end when they are there, without a sign that more is left out", () => {
    const said = read(`${filler(60)} the last wing`, "wing")
    expect(said).toMatch(/^…filler\d+ .* the last \[wing\]$/)
    expect(said.length).toBeGreaterThan(200)
  })

  it("never lose a word of his at the edge, also when it is joined to another", () => {
    const wide = `${filler(40)} upward-press ${"x".repeat(225)} neck-first ${filler(40)}`
    expect(read(wide, "press neck")).toMatch(/upward-\[press\] x+ \[neck\]-first/)
  })

  it.each([
    ["(", "a ( b", "a ( b"],
    ["wing (left)", "Left wing (", "[Left] [wing] ("],
    ["+ C7 [a-z]+ \\w $&", "C7 + a-z \\w $& b", "[C7] + a-z \\w $& b"],
    [".*", "any.*thing", "any.*thing"],
  ])("take %j as it is: no sign in it means anything", (words, text, said) => {
    expect(read(text, words)).toBe(said)
  })

  it.each([
    "Visible text:",
    "Visible text in reading order:",
    "Visible text,\nin reading order:",
    "Visible text in the image, in reading order:",
    "Visible text (reading order, as labeled in the illustration):",
    "Transcription of visible text, in reading order:",
    "The only visible text in reading order:",
  ])("leave out what the reader of a picture says itself: %j", (label) => {
    expect(read(`Rib ${label}\nthe wing: 1st. Description: a photo.`, "wing")).toBe(
      "Rib the [wing]: 1st. Description: a photo.",
    )
    // Not even when he looks for it, and then it takes no room either.
    expect(read(`${label} ${filler(60)}`, "visible text order")).toMatch(/^filler0 .* filler\d+…$/)
  })

  it.each([
    "There is no visible text in the picture. Description: a photo.",
    "There is no visible text on this slide\nDescription: a photo.",
    "There is no visible text here: a photo.",
    "The visible text is blurred. Description: a photo.",
    "Visible text\nBiceps: a wing.",
    "The invisible text: a wing.",
    "Read the text: a wing.",
  ])("leave every other sentence as it is: %j", (text) => {
    expect(read(text, "elbow")).toBe(text.replace("\n", " "))
  })

  it("leave what looks like a page's code as the words it is", () => {
    expect(excerpt("<b>wing</b> <script>", "wing")).toEqual([
      { text: "<b>", marked: false },
      { text: "wing", marked: true },
      { text: "</b> <script>", marked: false },
    ])
  })
})

describe("what the browser gets", () => {
  const COURSES = [
    { id: "a", title: "Neck basics" },
    { id: "b", title: "Shoulder rehab" },
  ]
  const source = (id: string, over: Partial<StudySource> = {}): [string, StudySource] => [
    id,
    {
      ...{ courseId: "a", fileId: "f1", fileName: "neck.pdf", page: 4, seconds: null, until: null, pictureOf: id },
      ...over,
    },
  ]
  const found = (id: string, course_id: string) =>
    passage(id, { course_id, text: "A wing.", snapshot_path: "secret/path.webp" })

  it("is each course with its name, and of each passage the link, its picture and the words, and nothing else", () => {
    const sources = new Map([
      source("p1"),
      source("p2", {
        ...{ courseId: "b", fileId: "f2", fileName: "talk.mp4", page: null },
        seconds: 204.6,
        until: 290,
      }),
    ])
    const words = [
      { text: "A ", marked: false },
      { text: "wing", marked: true },
      { text: ".", marked: false },
    ]
    expect(toCourseResults([[found("p2", "b")], [found("p1", "a")]], COURSES, sources, "wing")).toEqual([
      {
        id: "b",
        title: "Shoulder rehab",
        results: [
          {
            ...{ id: "p2", label: "talk.mp4, 3:24", href: "/admin/study/courses/b/files/f2?t=204.6&to=290" },
            ...{ pictureUrl: "/api/admin/study/passages/p2/picture", words, missing: [] },
          },
        ],
      },
      {
        id: "a",
        title: "Neck basics",
        results: [
          {
            ...{ id: "p1", label: "neck.pdf, page 4", href: "/admin/study/courses/a/files/f1?page=4" },
            ...{ pictureUrl: "/api/admin/study/passages/p1/picture", words, missing: [] },
          },
        ],
      },
    ])
  })

  it("has no result of a file or a course that was deleted meanwhile", () => {
    const sources = new Map([source("p1"), source("p3", { courseId: "gone" })])
    const picked = [[found("p1", "a"), found("p2", "a")], [found("p3", "gone")], [found("p4", "b")]]
    const left = toCourseResults(picked, COURSES, sources, "wing")
    expect(left.map((c) => [c.id, c.results.map((r) => r.id)])).toEqual([["a", ["p1"]]])
  })
})
