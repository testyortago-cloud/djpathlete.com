import { describe, it, expect } from "vitest"
import { kindLabel, lessonsFrom, type LessonEdit, type LessonExercise } from "../edit-lessons.js"

const LIBRARY = new Map<string, LessonExercise>([
  ["band-rotation", { name: "Banded shoulder rotation", category: ["mobility"], equipment_required: ["band"] }],
  ["hip-stretch", { name: "Hip flexor stretch", category: ["flexibility"], equipment_required: [] }],
  ["leg-press", { name: "Leg press", category: ["strength"], equipment_required: ["leg_press_machine"] }],
  ["nordic", { name: "Nordics", category: ["strength"], equipment_required: ["nordic_bench"] }],
  ["air-squat", { name: "Air squat", category: ["strength_endurance"], equipment_required: [] }],
])

function edit(over: Partial<LessonEdit> & Pick<LessonEdit, "exercise_id" | "action">): LessonEdit {
  return {
    ai_pick: over.action === "removed",
    program_id: "p1",
    client_id: "c1",
    slot_role: "accessory",
    source: "single",
    ...over,
  }
}
const removed = (exercise_id: string, program_id: string | null = "p1", over: Partial<LessonEdit> = {}) =>
  edit({ exercise_id, action: "removed", program_id, ...over })
const added = (exercise_id: string, program_id: string | null = "p1", over: Partial<LessonEdit> = {}) =>
  edit({ exercise_id, action: "added", program_id, ...over })
const times = <T>(n: number, make: (i: number) => T): T[] => Array.from({ length: n }, (_, i) => make(i))

describe("lessonsFrom: avoid", () => {
  it("lists an AI pick the coach took out of two programs, with the program count", () => {
    const { avoid } = lessonsFrom([removed("band-rotation", "p1"), removed("band-rotation", "p2")], LIBRARY)
    expect(avoid).toEqual([
      { exercise_id: "band-rotation", name: "Banded shoulder rotation", programs: 2, scope: "main" },
    ])
  })

  it("does not count the same program twice", () => {
    const { avoid } = lessonsFrom([removed("band-rotation", "p1"), removed("band-rotation", "p1")], LIBRARY)
    expect(avoid).toEqual([])
  })

  it("leaves out an exercise the coach also puts in", () => {
    const edits = [removed("leg-press", "p1"), removed("leg-press", "p2"), added("leg-press", "p3")]
    expect(lessonsFrom(edits, LIBRARY).avoid).toEqual([])
    // Control: the same removals without the addition are a lesson.
    expect(lessonsFrom(edits.slice(0, 2), LIBRARY).avoid).toHaveLength(1)
  })

  it("ignores taking out an exercise the coach had added themselves", () => {
    const edits = [removed("nordic", "p1", { ai_pick: false }), removed("nordic", "p2", { ai_pick: false })]
    expect(lessonsFrom(edits, LIBRARY).avoid).toEqual([])
  })

  it("ignores picks that went out with a cleared day or a deleted week", () => {
    const cleared = [
      removed("band-rotation", "p1", { source: "clear_day" }),
      removed("band-rotation", "p2", { source: "clear_day" }),
    ]
    const deleted = [
      removed("band-rotation", "p1", { source: "delete_week" }),
      removed("band-rotation", "p2", { source: "delete_week" }),
    ]
    expect(lessonsFrom(cleared, LIBRARY).avoid).toEqual([])
    expect(lessonsFrom(deleted, LIBRARY).avoid).toEqual([])
  })

  it("skips an exercise that can no longer be picked", () => {
    expect(lessonsFrom([removed("gone", "p1"), removed("gone", "p2")], LIBRARY).avoid).toEqual([])
  })
})

describe("lessonsFrom: programs the log can no longer name", () => {
  it("falls back to the client when the program was deleted", () => {
    const edits = [
      removed("band-rotation", null, { client_id: "c1" }),
      removed("band-rotation", null, { client_id: "c2" }),
    ]
    expect(lessonsFrom(edits, LIBRARY).avoid[0]?.programs).toBe(2)
  })

  it("never lets rows with no program and no client look like several programs", () => {
    const edits = times(3, () => removed("band-rotation", null, { client_id: null }))
    expect(lessonsFrom(edits, LIBRARY).avoid).toEqual([])
  })
})

describe("lessonsFrom: prefer and block suggestions", () => {
  it("lists an exercise the coach put into two programs", () => {
    const { prefer } = lessonsFrom([added("nordic", "p1"), added("nordic", "p2")], LIBRARY)
    expect(prefer).toEqual([{ exercise_id: "nordic", name: "Nordics", programs: 2 }])
  })

  it("needs more programs added to than removed from", () => {
    const edits = [added("nordic", "p1"), added("nordic", "p2"), removed("nordic", "p3"), removed("nordic", "p4")]
    const lessons = lessonsFrom(edits, LIBRARY)
    expect(lessons.prefer).toEqual([])
    expect(lessons.avoid).toEqual([])
  })

  it("suggests a block at three programs, not at two", () => {
    const two = [removed("band-rotation", "p1"), removed("band-rotation", "p2")]
    expect(lessonsFrom(two, LIBRARY).blockSuggestions).toEqual([])
    const three = [...two, removed("band-rotation", "p3")]
    expect(lessonsFrom(three, LIBRARY).blockSuggestions).toEqual([
      { exercise_id: "band-rotation", name: "Banded shoulder rotation", programs: 3, scope: "main" },
    ])
  })

  it("orders by program count, then name", () => {
    const edits = [
      ...times(2, (i) => removed("hip-stretch", `p${i}`)),
      ...times(3, (i) => removed("band-rotation", `p${i}`)),
      ...times(2, (i) => removed("air-squat", `p${i}`)),
    ]
    expect(lessonsFrom(edits, LIBRARY).avoid.map((a) => a.exercise_id)).toEqual([
      "band-rotation",
      "air-squat",
      "hip-stretch",
    ])
  })
})

describe("lessonsFrom: tendencies", () => {
  // 20 no-equipment flexibility picks taken out, 10 loaded strength exercises put in.
  const takenOut = times(20, (i) => removed("hip-stretch", `p${i}`))
  const putIn = times(10, (i) => added("leg-press", `p${i}`))

  it("names the kinds the coach takes out and the kinds they put in", () => {
    const { tendencies } = lessonsFrom([...takenOut, ...putIn], LIBRARY)
    expect(tendencies).toEqual(
      expect.arrayContaining([
        { direction: "takes_out", kind: "flexibility", removed: 20, added: 0 },
        { direction: "takes_out", kind: "no_equipment", removed: 20, added: 0 },
        { direction: "puts_in", kind: "strength", removed: 0, added: 10 },
        { direction: "puts_in", kind: "loaded", removed: 0, added: 10 },
      ]),
    )
    expect(tendencies).toHaveLength(4)
  })

  it("says nothing below 20 removals or below 10 additions", () => {
    expect(lessonsFrom([...takenOut.slice(0, 19), ...putIn], LIBRARY).tendencies).toEqual([])
    expect(lessonsFrom([...takenOut, ...putIn.slice(0, 9)], LIBRARY).tendencies).toEqual([])
  })

  it("says nothing about a kind the coach takes out and puts in at the same rate", () => {
    const edits = [...times(20, (i) => removed("leg-press", `p${i}`)), ...times(10, (i) => added("nordic", `q${i}`))]
    expect(lessonsFrom(edits, LIBRARY).tendencies).toEqual([])
  })

  it("leaves out removals from warm-up, activation and cool-down slots", () => {
    for (const slot_role of ["warm_up", "activation", "cool_down"]) {
      const prep = takenOut.map((e) => ({ ...e, slot_role }))
      expect(lessonsFrom([...prep, ...putIn], LIBRARY).tendencies).toEqual([])
    }
    // Control: a row with no recorded slot (before migration 00303) still counts.
    const unknownSlot = takenOut.map((e) => ({ ...e, slot_role: null }))
    expect(lessonsFrom([...unknownSlot, ...putIn], LIBRARY).tendencies).toHaveLength(4)
  })

  it("counts a cleared day but never a deleted week", () => {
    const cleared = takenOut.map((e) => ({ ...e, source: "clear_day" as const }))
    expect(lessonsFrom([...cleared, ...putIn], LIBRARY).tendencies).toHaveLength(4)
    const deleted = takenOut.map((e) => ({ ...e, source: "delete_week" as const }))
    expect(lessonsFrom([...deleted, ...putIn], LIBRARY).tendencies).toEqual([])
  })

  it("does not count a removal of the coach's own addition", () => {
    const own = takenOut.map((e) => ({ ...e, ai_pick: false }))
    expect(lessonsFrom([...own, ...putIn], LIBRARY).tendencies).toEqual([])
  })
})

// 2026-12-01, the owner: "it should be smart enough to decide what exercise is best", not "he removed it, so
// never again". An edit counts for the next program only when it was made for an athlete at that level.
describe("lessonsFrom: for one athlete", () => {
  const forLevel = (level: string | null, e: LessonEdit): LessonEdit => ({ ...e, client_level: level })
  const eliteRemovals = [forLevel("elite", removed("air-squat", "p1")), forLevel("elite", removed("air-squat", "p2"))]

  it("avoids an exercise for athletes at the level it was taken out for, and not for others", () => {
    expect(lessonsFrom(eliteRemovals, LIBRARY, { level: "elite" }).avoid.map((a) => a.exercise_id)).toEqual([
      "air-squat",
    ])
    // Advanced and elite are one band.
    expect(lessonsFrom(eliteRemovals, LIBRARY, { level: "advanced" }).avoid).toHaveLength(1)
    expect(lessonsFrom(eliteRemovals, LIBRARY, { level: "intermediate" }).avoid).toEqual([])
    expect(lessonsFrom(eliteRemovals, LIBRARY, { level: "beginner" }).avoid).toEqual([])
  })

  it("counts every edit when the athlete has no recorded level", () => {
    for (const level of [null, undefined, "unranked"]) {
      expect(lessonsFrom(eliteRemovals, LIBRARY, { level }).avoid).toHaveLength(1)
    }
    expect(lessonsFrom(eliteRemovals, LIBRARY).avoid).toHaveLength(1)
  })

  it("counts an edit for a client of unknown level for every athlete", () => {
    const unknown = [forLevel(null, removed("air-squat", "p1")), removed("air-squat", "p2")]
    expect(lessonsFrom(unknown, LIBRARY, { level: "beginner" }).avoid).toHaveLength(1)
    expect(lessonsFrom(unknown, LIBRARY, { level: "elite" }).avoid).toHaveLength(1)
  })

  it("stops avoiding an exercise once the coach puts it back for an athlete at that level", () => {
    const putBack = [...eliteRemovals, forLevel("advanced", added("air-squat", "p3"))]
    expect(lessonsFrom(putBack, LIBRARY, { level: "elite" }).avoid).toEqual([])
    // Control: without the addition it is avoided.
    expect(lessonsFrom(eliteRemovals, LIBRARY, { level: "elite" }).avoid).toHaveLength(1)
  })

  it("keeps avoiding it for elite athletes when the coach only put it in for a beginner", () => {
    const edits = [
      ...eliteRemovals,
      forLevel("beginner", added("air-squat", "p3")),
      forLevel("beginner", added("air-squat", "p4")),
    ]
    expect(lessonsFrom(edits, LIBRARY, { level: "elite" }).avoid.map((a) => a.exercise_id)).toEqual(["air-squat"])
    // For a beginner the same history reads the other way round.
    const beginner = lessonsFrom(edits, LIBRARY, { level: "beginner" })
    expect(beginner.avoid).toEqual([])
    expect(beginner.prefer).toEqual([{ exercise_id: "air-squat", name: "Air squat", programs: 2 }])
  })

  it("avoids it at every level once it came out of three programs across two level bands", () => {
    const across = [
      forLevel("elite", removed("band-rotation", "p1")),
      forLevel("elite", removed("band-rotation", "p2")),
      forLevel("intermediate", removed("band-rotation", "p3")),
    ]
    // A beginner's program has no removal at its own level, but the coach plainly does not want the exercise.
    expect(lessonsFrom(across, LIBRARY, { level: "beginner" }).avoid).toEqual([
      { exercise_id: "band-rotation", name: "Banded shoulder rotation", programs: 3 },
    ])
    // Not from one band alone, however many programs.
    const oneBand = [1, 2, 3, 4].map((n) => forLevel("elite", removed("band-rotation", `p${n}`)))
    expect(lessonsFrom(oneBand, LIBRARY, { level: "beginner" }).avoid).toEqual([])
    // Not at two programs.
    expect(lessonsFrom(across.slice(1), LIBRARY, { level: "beginner" }).avoid).toEqual([])
    // And not once the coach has put it in for anyone.
    expect(
      lessonsFrom([...across, forLevel("beginner", added("band-rotation", "p9"))], LIBRARY, { level: "beginner" })
        .avoid,
    ).toEqual([])
  })

  it("reads the kinds the coach takes out from that level's edits only", () => {
    const takenOut = times(20, (i) => forLevel("elite", removed("hip-stretch", `p${i}`)))
    const putIn = times(10, (i) => forLevel("elite", added("leg-press", `p${i}`)))
    expect(lessonsFrom([...takenOut, ...putIn], LIBRARY, { level: "elite" }).tendencies).toHaveLength(4)
    expect(lessonsFrom([...takenOut, ...putIn], LIBRARY, { level: "beginner" }).tendencies).toEqual([])
    // Removals for elite athletes and additions for beginners are two different stories: neither level has both
    // sides, so neither reads a tendency out of them.
    const putInForBeginners = times(10, (i) => forLevel("beginner", added("leg-press", `q${i}`)))
    expect(lessonsFrom([...takenOut, ...putInForBeginners], LIBRARY, { level: "beginner" }).tendencies).toEqual([])
    expect(lessonsFrom([...takenOut, ...putInForBeginners], LIBRARY, { level: "elite" }).tendencies).toEqual([])
    // Control: read with no level, the same edits do add up to one.
    expect(lessonsFrom([...takenOut, ...putInForBeginners], LIBRARY).tendencies).toHaveLength(4)
  })
})

describe("lessonsFrom: which kind of slot an avoid came from", () => {
  const from = (slot_role: string | null, program: string) => removed("band-rotation", program, { slot_role })

  it("says main when every removal came from main work", () => {
    expect(lessonsFrom([from("accessory", "p1"), from("primary_compound", "p2")], LIBRARY).avoid[0].scope).toBe("main")
  })

  it("says prep when every removal came from a warm-up, activation or cool-down slot", () => {
    expect(lessonsFrom([from("warm_up", "p1"), from("cool_down", "p2")], LIBRARY).avoid[0].scope).toBe("prep")
  })

  it("says nothing when they are mixed, or the slot was not recorded", () => {
    expect(lessonsFrom([from("warm_up", "p1"), from("accessory", "p2")], LIBRARY).avoid[0]).not.toHaveProperty("scope")
    expect(lessonsFrom([from(null, "p1"), from("accessory", "p2")], LIBRARY).avoid[0]).not.toHaveProperty("scope")
    // Two kinds inside one program count as mixed too.
    expect(
      lessonsFrom([from("warm_up", "p1"), from("accessory", "p1"), from("accessory", "p2")], LIBRARY).avoid[0],
    ).not.toHaveProperty("scope")
    // Every removal logged before the slot was recorded (all of production's rows until 2026-12-01).
    expect(lessonsFrom([from(null, "p1"), from(null, "p2")], LIBRARY).avoid[0]).not.toHaveProperty("scope")
  })
})

describe("kindLabel", () => {
  it("reads as words", () => {
    expect(kindLabel("strength_endurance")).toBe("strength endurance exercises")
    expect(kindLabel("no_equipment")).toBe("exercises that need no equipment")
    expect(kindLabel("loaded")).toBe("exercises that use equipment")
  })
})
