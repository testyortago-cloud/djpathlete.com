import { describe, it, expect } from "vitest"
import { aiGenerationRequestSchema, MAX_COACH_INSTRUCTIONS } from "@/lib/validators/ai-generation"
import { formatFieldErrorList } from "@/lib/errors/humanize"

const base = { goals: ["muscle_gain"], duration_weeks: 4, sessions_per_week: 2 }

describe("aiGenerationRequestSchema additional_instructions", () => {
  // Regression (2026-12-07): the coach's own instructions run 1,400-1,700 characters (longest on prod: 1,692).
  // The Templates button appends a template (longest program template: 1,755) with no length check, which passed
  // the old 2,000 cap and failed the whole generation as a bare "Invalid request data".
  it("accepts the coach's longest real instructions with the longest template appended", () => {
    const text = `${"x".repeat(1692)}\n\n${"y".repeat(1755)}`
    expect(aiGenerationRequestSchema.safeParse({ ...base, additional_instructions: text }).success).toBe(true)
  })

  it("still caps the instructions, and the refusal names the field and the limit", () => {
    const r = aiGenerationRequestSchema.safeParse({
      ...base,
      additional_instructions: "x".repeat(MAX_COACH_INSTRUCTIONS + 1),
    })
    expect(r.success).toBe(false)
    // The route answers with flatten().fieldErrors; the dialog shows the first line of this list.
    expect(formatFieldErrorList(r.error!.flatten().fieldErrors)[0]).toBe(
      `Additional instructions is too long (max ${MAX_COACH_INSTRUCTIONS} characters)`,
    )
  })
})
