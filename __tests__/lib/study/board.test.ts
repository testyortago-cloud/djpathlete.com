// @vitest-environment node
import { describe, it, expect } from "vitest"
import { looseIn, toArrangement, withNewGroup, withoutGroup, withSuggestion, type Board } from "@/lib/study/board"

const ITEMS = ["a", "b", "c", "d"].map((id) => ({ id, name: id.toUpperCase() }))
const ALL = ITEMS.map((i) => i.id)
const BOARD: Board = {
  groups: [
    { id: "g1", title: "Knee" },
    { id: "g2", title: "Lessons", stays: "1 lesson with 2 files." },
  ],
  place: { a: "g1", b: null, c: "g2", d: null },
}
/** Each group by its name, with what is in it. */
const shown = (board: Board) => toArrangement(board, ITEMS).groups.map((g) => [g.title, ...g.items])

describe("changing it by hand", () => {
  it("adds a group without a name, with a thing in it or empty", () => {
    expect(withNewGroup(BOARD, "g3").place).toEqual(BOARD.place)
    const board = withNewGroup(BOARD, "g3", "b")
    expect(board.groups.at(-1)).toEqual({ id: "g3", title: "" })
    expect(board.place).toEqual({ ...BOARD.place, b: "g3" })
  })

  it("removes a group, and what was in it is in none", () => {
    const board = withoutGroup(BOARD, "g1")
    expect(board.groups.map((g) => g.id)).toEqual(["g2"])
    expect(board.place).toEqual({ a: null, b: null, c: "g2", d: null })
  })

  it("counts something that the board does not know as in none", () => {
    expect(looseIn(BOARD, [...ITEMS, { id: "new", name: "New" }]).map((i) => i.id)).toEqual(["b", "d", "new"])
  })
})

describe("a suggestion", () => {
  it("of what is in none leaves the rest where it is, and uses the group that is there", () => {
    // The places are those in the list that was sent: b is 0 and d is 1.
    const said = {
      groups: [
        { title: "knee", items: [0] },
        { title: "Neck", items: [1] },
      ],
    }
    const board = withSuggestion(BOARD, ["b", "d"], said, false)
    expect(shown(board)).toEqual([
      ["Knee", "a", "b"],
      ["Lessons", "c"],
      ["Neck", "d"],
    ])
    expect(board.place.b).toBe("g1")
  })

  it("of everything starts anew: only a group that can't be removed stays, empty or not", () => {
    const said = { groups: [{ title: "Neck", items: [0, 2] }] }
    expect(shown(withSuggestion(BOARD, ALL, said, true))).toEqual([["Lessons"], ["Neck", "a", "c"]])
  })

  it("of everything keeps the id of a group that it names again, so that Undo and links find it", () => {
    const board = withSuggestion(BOARD, ALL, { groups: [{ title: "KNEE", items: [3] }] }, true)
    expect(board.groups.map((g) => g.id)).toEqual(["g2", "g1"])
    expect(board.place).toEqual({ a: null, b: null, c: null, d: "g1" })
  })

  it("ignores a place that is not in the list that was sent", () => {
    expect(withSuggestion(BOARD, ["b"], { groups: [{ title: "Knee", items: [0, 7] }] }, false).place).toEqual({
      ...BOARD.place,
      b: "g1",
    })
  })

  it("changes nothing on the board it was made from", () => {
    const before = structuredClone(BOARD)
    withSuggestion(BOARD, ALL, { groups: [{ title: "Neck", items: [0] }] }, false)
    expect(BOARD).toEqual(before)
  })
})

it("is saved with the names tidied, in the order of the things, and with what is in no group", () => {
  const board = { groups: [{ id: "g1", title: "  Knee " }], place: { d: "g1", a: "g1" } }
  expect(toArrangement(board, ITEMS)).toEqual({
    groups: [{ id: "g1", title: "Knee", items: ["a", "d"] }],
    rest: ["b", "c"],
  })
})
