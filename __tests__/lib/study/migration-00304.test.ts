// @vitest-environment node
// The file-link design of 00304 is a set of parts that only work together; each part alone looks removable.
// Round 1 shipped a MATCH FULL foreign key that refused every file with a module and no lesson.
import { describe, it, expect } from "vitest"
import { readFileSync } from "fs"
import path from "path"

const sql = readFileSync(path.join(process.cwd(), "supabase/migrations/00304_study_library.sql"), "utf8")
const code = sql.replace(/--.*$/gm, "")

describe("migration 00304 file links", () => {
  it("lesson-in-module FK is a plain FK: not MATCH FULL, not deferrable", () => {
    const fk = code.match(/study_files_lesson_module_fkey[\s\S]*?,\n\s*constraint/)![0]
    expect(fk).not.toMatch(/match full/i)
    expect(fk).not.toMatch(/deferrable/i)
    expect(fk).toMatch(/on delete set null \(lesson_id\)/)
  })
  it("a lesson needs a module (CHECK), and a trigger clears the lesson when the module is nulled", () => {
    expect(code).toMatch(/study_files_lesson_needs_module check \(lesson_id is null or module_id is not null\)/)
    expect(code).toMatch(/function public\.study_files_clear_orphan_lesson\(\)/)
    expect(code).toMatch(/old\.module_id is not null and new\.module_id is null/)
    expect(code).toMatch(/before insert or update on public\.study_files/)
  })
})
