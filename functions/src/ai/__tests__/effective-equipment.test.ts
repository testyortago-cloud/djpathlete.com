import { describe, it, expect } from "vitest"
import { analyzerEquipmentLine, resolveEffectiveEquipment } from "../shared-helpers.js"

const PROFILE = ["dumbbell", "barbell", "cable_machine"]

describe("resolveEffectiveEquipment — precedence", () => {
  it("uses the profile, widened by equipment the coach named, when nothing constrains it", () => {
    const r = resolveEffectiveEquipment({
      override: null,
      profileEquipment: PROFILE,
      intentRequired: ["kettlebell"],
      intentOnly: null,
    })
    expect(r.equipment.sort()).toEqual(["barbell", "cable_machine", "dumbbell", "kettlebell"])
    expect(r.strict).toBe(false)
    expect(r.source).toBe("profile")
  })

  it("an explicit override REPLACES the profile rather than adding to it", () => {
    const r = resolveEffectiveEquipment({
      override: ["yoga_mat"],
      profileEquipment: PROFILE,
      intentRequired: [],
      intentOnly: null,
    })
    expect(r.equipment).toEqual(["yoga_mat"])
    expect(r.strict).toBe(true)
    expect(r.source).toBe("override")
  })

  it("an EMPTY override means nothing at all, not 'unset'", () => {
    const r = resolveEffectiveEquipment({
      override: [],
      profileEquipment: PROFILE,
      intentRequired: [],
      intentOnly: null,
    })
    expect(r.equipment).toEqual([])
    expect(r.strict).toBe(true)
    expect(r.source).toBe("override")
  })

  it("an override is NOT widened by equipment inferred from the coach's prose", () => {
    // Otherwise unticking "dumbbell" and writing "hotel week" hands it back.
    const r = resolveEffectiveEquipment({
      override: ["yoga_mat"],
      profileEquipment: PROFILE,
      intentRequired: ["dumbbell"],
      intentOnly: null,
    })
    expect(r.equipment).toEqual(["yoga_mat"])
  })

  it("a typed restriction narrows the profile when no override was set", () => {
    const r = resolveEffectiveEquipment({
      override: null,
      profileEquipment: PROFILE,
      intentRequired: [],
      intentOnly: [],
    })
    expect(r.equipment).toEqual([])
    expect(r.strict).toBe(true)
    expect(r.source).toBe("instructions")
  })

  it("a typed 'bands only' restriction wins over the client's full gym", () => {
    const r = resolveEffectiveEquipment({
      override: null,
      profileEquipment: PROFILE,
      intentRequired: [],
      intentOnly: ["resistance_band"],
    })
    expect(r.equipment).toEqual(["resistance_band"])
    expect(r.strict).toBe(true)
  })

  it("an explicit override beats a typed restriction — the coach ticked boxes second", () => {
    const r = resolveEffectiveEquipment({
      override: ["dumbbell"],
      profileEquipment: PROFILE,
      intentRequired: [],
      intentOnly: [],
    })
    expect(r.equipment).toEqual(["dumbbell"])
    expect(r.source).toBe("override")
  })

  it("treats a null/undefined override as 'no override'", () => {
    for (const override of [null, undefined]) {
      const r = resolveEffectiveEquipment({
        override,
        profileEquipment: PROFILE,
        intentRequired: [],
        intentOnly: null,
      })
      expect(r.source).toBe("profile")
      expect(r.strict).toBe(false)
    }
  })

  it("deduplicates without reordering the surviving items", () => {
    const r = resolveEffectiveEquipment({
      override: null,
      profileEquipment: ["dumbbell", "dumbbell", "bench"],
      intentRequired: ["bench"],
      intentOnly: null,
    })
    expect(r.equipment).toEqual(["dumbbell", "bench"])
  })

  // 2026-10-01, Chris H: a program with NO client has no profile, so the profile
  // list was [] and the whole library was filtered to "no equipment" (767 -> 102),
  // taking every exercise in his pool with it. No profile is "unknown", not "none".
  describe("no profile at all (no client, or 'ignore profile')", () => {
    const LIBRARY = ["bench", "dumbbell", "stability_ball", "barbell"]

    it("makes the whole library's equipment available instead of nothing", () => {
      const r = resolveEffectiveEquipment({
        override: null,
        profileEquipment: null,
        libraryEquipment: LIBRARY,
        intentRequired: [],
        intentOnly: null,
      })
      expect(r.equipment).toEqual(LIBRARY)
      expect(r.strict).toBe(false)
      expect(r.source).toBe("unknown")
    })

    it("still lets an explicit override or a typed restriction bind", () => {
      expect(
        resolveEffectiveEquipment({
          override: [],
          profileEquipment: null,
          libraryEquipment: LIBRARY,
          intentRequired: [],
          intentOnly: null,
        }),
      ).toMatchObject({ equipment: [], strict: true, source: "override" })
      expect(
        resolveEffectiveEquipment({
          override: null,
          profileEquipment: null,
          libraryEquipment: LIBRARY,
          intentRequired: [],
          intentOnly: ["resistance_band"],
        }),
      ).toMatchObject({ equipment: ["resistance_band"], strict: true, source: "instructions" })
    })

    it("a client whose profile lists NO equipment is still bodyweight-only", () => {
      const r = resolveEffectiveEquipment({
        override: null,
        profileEquipment: [],
        libraryEquipment: LIBRARY,
        intentRequired: [],
        intentOnly: null,
      })
      expect(r.equipment).toEqual([])
      expect(r.source).toBe("profile")
    })
  })
})

// 2026-12-01: 3 of 16 clients with AI programs had an EMPTY equipment list, which silently made their library
// bodyweight-only. The coach's default list (AI Program Policy) now stands in for an empty profile list.
describe("resolveEffectiveEquipment — the coach's default list", () => {
  const DEFAULT = ["barbell", "rack", "leg_press_machine"]
  const base = { override: null, intentRequired: [] as string[], intentOnly: null }

  it("stands in for a profile that lists nothing, widened by equipment the coach named", () => {
    const r = resolveEffectiveEquipment({
      ...base,
      profileEquipment: [],
      defaultEquipment: DEFAULT,
      intentRequired: ["band"],
    })
    expect(r.equipment.sort()).toEqual(["band", "barbell", "leg_press_machine", "rack"])
    expect(r.source).toBe("coach_default")
    // A guess, like the profile: the full-gym shortcut and named exercises still apply.
    expect(r.strict).toBe(false)
  })

  it("never replaces a profile that lists something", () => {
    const r = resolveEffectiveEquipment({ ...base, profileEquipment: ["dumbbell"], defaultEquipment: DEFAULT })
    expect(r.equipment).toEqual(["dumbbell"])
    expect(r.source).toBe("profile")
  })

  it("leaves an empty profile empty when the coach has set no default", () => {
    for (const defaultEquipment of [undefined, null, []]) {
      const r = resolveEffectiveEquipment({ ...base, profileEquipment: [], defaultEquipment })
      expect(r.equipment).toEqual([])
      expect(r.source).toBe("profile")
    }
  })

  it("loses to the per-run override, even an empty one, and to a restriction in the instructions", () => {
    const override = resolveEffectiveEquipment({
      ...base,
      override: [],
      profileEquipment: [],
      defaultEquipment: DEFAULT,
    })
    expect(override).toEqual({ equipment: [], strict: true, source: "override" })
    const restricted = resolveEffectiveEquipment({
      ...base,
      intentOnly: ["band"],
      profileEquipment: [],
      defaultEquipment: DEFAULT,
    })
    expect(restricted).toEqual({ equipment: ["band"], strict: true, source: "instructions" })
  })

  it("does not apply when there is no profile at all", () => {
    const r = resolveEffectiveEquipment({
      ...base,
      profileEquipment: null,
      libraryEquipment: ["trx"],
      defaultEquipment: DEFAULT,
    })
    expect(r.equipment).toEqual(["trx"])
    expect(r.source).toBe("unknown")
  })
})

// The analyzer reads the profile's own equipment list and writes avoid_equipment constraints the validator then
// enforces. It has to be told whenever the run uses a different list, or it rules out what the default allowed.
describe("analyzerEquipmentLine", () => {
  const DEFAULT = ["barbell", "rack"]

  it("names the coach's default list when the profile lists nothing", () => {
    const line = analyzerEquipmentLine({ override: null, profileEquipment: [], defaultEquipment: DEFAULT })
    expect(line).toContain("the coach's default list")
    expect(line).toContain("barbell, rack")
  })

  it("says nothing when the profile lists its own equipment, or there is no default", () => {
    expect(analyzerEquipmentLine({ override: null, profileEquipment: ["dumbbell"], defaultEquipment: DEFAULT })).toBe(
      "",
    )
    expect(analyzerEquipmentLine({ override: null, profileEquipment: [], defaultEquipment: [] })).toBe("")
    expect(analyzerEquipmentLine({ override: null, profileEquipment: [], defaultEquipment: undefined })).toBe("")
  })

  it("says nothing when there is no profile: the default does not apply there", () => {
    expect(analyzerEquipmentLine({ override: null, profileEquipment: null, defaultEquipment: DEFAULT })).toBe("")
  })

  it("gives the per-run override, which outranks the default, in the wording used before", () => {
    expect(analyzerEquipmentLine({ override: ["band"], profileEquipment: [], defaultEquipment: DEFAULT })).toBe(
      "- Equipment override: band",
    )
  })

  it("is what the full-program orchestrator sends the analyzer", async () => {
    const { readFileSync } = await import("node:fs")
    const src = readFileSync(new URL("../orchestrator.ts", import.meta.url), "utf8")
    expect(src).toMatch(
      /analyzerEquipmentLine\(\{ override: request\.equipment_override,[^}]*defaultEquipment: coachPolicy\?\.default_equipment \}\)/,
    )
  })
})
