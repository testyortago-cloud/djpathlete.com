// @vitest-environment node
import { describe, it, expect } from "vitest"
import { courseStatus, uploadStopped } from "@/lib/study/course-status"

describe("courseStatus", () => {
  it("no files: No files yet (neutral)", () => {
    expect(courseStatus([])).toEqual({ label: "No files yet", tone: "neutral" })
  })

  it("every file ready: Ready (success)", () => {
    expect(courseStatus([{ status: "ready" }, { status: "ready" }])).toEqual({ label: "Ready", tone: "success" })
  })

  it("any failed or unreadable file wins, even beside ready ones: Needs a look (danger)", () => {
    const needs = { label: "Needs a look", tone: "danger" }
    expect(courseStatus([{ status: "ready" }, { status: "failed" }])).toEqual(needs)
    expect(courseStatus([{ status: "uploaded" }, { status: "unreadable" }])).toEqual(needs)
  })

  it("anything else still to be read: Waiting to be read (info)", () => {
    const waiting = { label: "Waiting to be read", tone: "info" }
    expect(courseStatus([{ status: "ready" }, { status: "uploaded" }])).toEqual(waiting)
    expect(courseStatus([{ status: "uploading" }])).toEqual(waiting)
  })

  it("a file being read right now: Reading… (info), not Waiting to be read", () => {
    const reading = { label: "Reading…", tone: "info" }
    expect(courseStatus([{ status: "processing" }])).toEqual(reading)
    expect(courseStatus([{ status: "ready" }, { status: "uploaded" }, { status: "processing" }])).toEqual(reading)
  })

  const NOW = Date.parse("2026-12-22T12:00:00Z")
  const madeAgo = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString()

  it("an upload that stopped over 6 hours ago needs a look; a younger one is still waiting", () => {
    expect(courseStatus([{ status: "ready" }, { status: "uploading", created_at: madeAgo(6 * 60 + 1) }], NOW)).toEqual({
      label: "Needs a look",
      tone: "danger",
    })
    // A big video on a slow line can take over an hour: still going, not stopped.
    expect(courseStatus([{ status: "uploading", created_at: madeAgo(6 * 60 - 1) }], NOW)).toEqual({
      label: "Waiting to be read",
      tone: "info",
    })
  })
})

describe("uploadStopped", () => {
  const NOW = Date.parse("2026-12-22T12:00:00Z")
  const at = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString()

  it("is an upload still going 6 hours after its row was made, and nothing else", () => {
    expect(uploadStopped({ status: "uploading", created_at: at(6 * 60 + 1) }, NOW)).toBe(true)
    expect(uploadStopped({ status: "uploading", created_at: at(6 * 60 - 1) }, NOW)).toBe(false)
    expect(uploadStopped({ status: "uploading", created_at: at(2 * 60) }, NOW)).toBe(false)
    expect(uploadStopped({ status: "uploaded", created_at: at(600) }, NOW)).toBe(false)
    expect(uploadStopped({ status: "uploading" }, NOW)).toBe(false)
  })
})
