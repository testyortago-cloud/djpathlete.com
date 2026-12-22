import type { ProgramWeek } from "./types.js"

/**
 * The architect's slots, made checkable (2026-10-04). target_muscles was free
 * text — the prompt's own examples wrote "anti-rotation", "cardiovascular",
 * "single-leg stability" — and the selector was told to match it against the
 * library's primary_muscles, which it cannot. Numbers had no bounds anywhere:
 * 0 sets, RPE 11 and 900 s rest all passed the schema.
 */

export function normalizeMuscleName(m: string): string {
  return m
    .trim()
    .toLowerCase()
    .replace(/[\s-]+/g, "_")
}

/** Distinct library muscles with at least `minUses` uses. Live library (2026-10-04): 18 main values. */
export function muscleVocabulary(library: Array<{ primary_muscles?: string[] | null }>, minUses = 3): string[] {
  const counts = new Map<string, number>()
  for (const ex of library)
    for (const m of ex.primary_muscles ?? []) {
      const k = normalizeMuscleName(m)
      if (k) counts.set(k, (counts.get(k) ?? 0) + 1)
    }
  return [...counts.entries()].filter(([, n]) => n >= minUses).map(([m]) => m)
}

/** Words the architect writes that are not library muscles. Applied only when the word is not itself in the list. */
const MUSCLE_ALIASES: Record<string, string[]> = {
  anti_rotation: ["core", "obliques"],
  anti_extension: ["core"],
  anti_lateral_flexion: ["obliques", "core"],
  abs: ["core"],
  rectus_abdominis: ["core"],
  transverse_abdominis: ["core"],
  scapular_stabilizers: ["upper_back"],
  rhomboids: ["upper_back"],
  rotator_cuff: ["shoulders"],
  rear_delts: ["shoulders"],
  delts: ["shoulders"],
  deltoids: ["shoulders"],
  quads: ["quadriceps"],
  hams: ["hamstrings"],
  glute: ["glutes"],
  erectors: ["lower_back"],
  spinal_erectors: ["lower_back"],
  posterior_chain: ["glutes", "hamstrings"],
  single_leg_stability: ["glutes"],
  hip_stabilizers: ["glutes", "abductors"],
  pecs: ["chest"],
  latissimus_dorsi: ["lats"],
}

const PATTERN_DEFAULT_MUSCLES: Record<string, string[]> = {
  squat: ["quadriceps", "glutes"],
  lunge: ["quadriceps", "glutes"],
  hinge: ["hamstrings", "glutes"],
  push: ["chest", "shoulders", "triceps"],
  pull: ["lats", "upper_back", "biceps"],
  carry: ["core", "forearms"],
  rotation: ["obliques", "core"],
  isometric: ["core"],
  locomotion: ["calves", "glutes"],
  conditioning: ["quadriceps", "glutes"],
}

/** Words the architect writes for a pattern the schema does not have, mapped to where the library files them. */
const PATTERN_WORDS: Array<[RegExp, string]> = [
  [/plyo|jump|hop|bound|explosive|power|reactive|sprint|agility|speed/, "locomotion"],
  [/throw|toss|slam|med_ball|medicine_ball/, "rotation"],
  [/anti_|core|brace|stabili|mobility|stretch|flexibility/, "isometric"],
]
const ROLE_PATTERN: Record<string, string> = {
  power: "locomotion",
  warm_up: "isometric",
  cool_down: "isometric",
  activation: "isometric",
}

function patternFor(raw: string, role: unknown): string {
  const v = raw.trim().toLowerCase()
  for (const [re, pattern] of PATTERN_WORDS) if (re.test(v)) return pattern
  const named = Object.keys(PATTERN_DEFAULT_MUSCLES).find((p) => v.includes(p))
  return named ?? ROLE_PATTERN[String(role)] ?? "conditioning"
}

/**
 * Runs inside programSkeletonSchema, before Zod checks a slot. The architect writes every slot of every week
 * in ONE answer, and one bad field refuses all of it. On 2026-12-21 a 12-week, 3-day, 12-exercise program
 * (~430 slots, ~8 minutes an answer) lost three answers in a row to one slip each (an unknown
 * movement_pattern, target_muscles as a string, a missing group_tag) and ran out of time before a single
 * exercise was picked. Only those slips are repaired; any other bad field still fails the parse. Done here
 * rather than in the schema's types so the JSON schema the model is shown stays the same.
 */
export function repairArchitectSlot(raw: unknown): unknown {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return raw
  const slot = { ...(raw as Record<string, unknown>) }
  for (const key of ["rpe_target", "tempo", "group_tag"]) if (slot[key] === undefined) slot[key] = null
  if (typeof slot.group_tag === "number") slot.group_tag = String(slot.group_tag)

  const fixes: string[] = []
  const pattern = slot.movement_pattern
  if (typeof pattern !== "string" || !Object.hasOwn(PATTERN_DEFAULT_MUSCLES, pattern)) {
    slot.movement_pattern = patternFor(String(pattern ?? ""), slot.role)
    fixes.push(`movement_pattern ${JSON.stringify(pattern)} -> ${slot.movement_pattern}`)
  }
  if (typeof slot.target_muscles === "string") {
    const from = slot.target_muscles
    slot.target_muscles = from.split(/[,;/]|\band\b/).map((m) => m.trim()).filter(Boolean)
    fixes.push(`target_muscles ${JSON.stringify(from)} -> list`)
  } else if (slot.target_muscles == null) {
    slot.target_muscles = PATTERN_DEFAULT_MUSCLES[slot.movement_pattern as string]
    fixes.push(`target_muscles missing -> ${slot.movement_pattern} defaults`)
  }
  if (fixes.length > 0) console.warn(`[architect-slot] ${String(slot.slot_id)}: ${fixes.join("; ")}`)
  return slot
}

export interface SlotChange {
  slot_id: string
  field: string
  from: unknown
  to: unknown
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v))

export function normalizeSkeletonInPlace(weeks: ProgramWeek[], vocab: string[]): SlotChange[] {
  const allowed = new Set(vocab)
  const changes: SlotChange[] = []
  for (const week of weeks)
    for (const day of week.days)
      for (const slot of day.slots) {
        const note = (field: string, from: unknown, to: unknown) =>
          changes.push({ slot_id: slot.slot_id, field, from, to })

        // Muscles
        const mapped: string[] = []
        for (const raw of slot.target_muscles ?? []) {
          const m = normalizeMuscleName(raw)
          const out = allowed.has(m) ? [m] : (MUSCLE_ALIASES[m] ?? []).filter((a) => allowed.has(a))
          for (const o of out) if (!mapped.includes(o)) mapped.push(o)
        }
        let muscles = mapped
        if (muscles.length === 0) {
          muscles = (PATTERN_DEFAULT_MUSCLES[slot.movement_pattern] ?? []).filter((a) => allowed.has(a))
        }
        if (muscles.length === 0) muscles = slot.target_muscles // nothing better: keep, never empty
        if (JSON.stringify(muscles) !== JSON.stringify(slot.target_muscles)) {
          note("target_muscles", slot.target_muscles, muscles)
          slot.target_muscles = muscles
        }

        // Numbers
        const sets = Number.isFinite(slot.sets) ? clamp(Math.round(slot.sets), 1, 10) : 3
        if (sets !== slot.sets) {
          note("sets", slot.sets, sets)
          slot.sets = sets
        }
        const rest = Number.isFinite(slot.rest_seconds) ? clamp(Math.round(slot.rest_seconds), 0, 600) : 90
        if (rest !== slot.rest_seconds) {
          note("rest_seconds", slot.rest_seconds, rest)
          slot.rest_seconds = rest
        }
        if (slot.rpe_target != null) {
          const rpe = Number.isFinite(slot.rpe_target) ? clamp(slot.rpe_target, 1, 10) : null
          if (rpe !== slot.rpe_target) {
            note("rpe_target", slot.rpe_target, rpe)
            slot.rpe_target = rpe
          }
        }
        if (slot.intensity_pct != null) {
          const pct = Number.isFinite(slot.intensity_pct) ? clamp(slot.intensity_pct, 30, 110) : null
          if (pct !== slot.intensity_pct) {
            note("intensity_pct", slot.intensity_pct, pct)
            slot.intensity_pct = pct
          }
        }
      }
  return changes
}

/**
 * intensity_pct × estimated 1RM becomes the athlete's suggested weight, so a
 * percentage the architect invented is a load nobody chose. Keep slot
 * percentages only when the coach's words contain one.
 */
export function stripUnrequestedIntensity(weeks: ProgramWeek[], coachText: string | undefined): SlotChange[] {
  if (/\d\s*%/.test(coachText ?? "")) return []
  const changes: SlotChange[] = []
  for (const week of weeks)
    for (const day of week.days)
      for (const slot of day.slots) {
        if (slot.intensity_pct == null) continue
        changes.push({ slot_id: slot.slot_id, field: "intensity_pct", from: slot.intensity_pct, to: null })
        slot.intensity_pct = null
      }
  return changes
}
