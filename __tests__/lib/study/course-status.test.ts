// @vitest-environment node
import { describe, it, expect } from "vitest"
import { courseStatus, fileNeedsHim, isWaitingToBeRead, uploadStopped } from "@/lib/study/course-status"

describe("courseStatus", () => {
  it("no files: No files yet (neutral)", () => {
    expect(courseStatus([])).toEqual({ label: "No files yet", tone: "neutral" })
  })

  it("every file ready: Ready (success)", () => {
    expect(
      courseStatus([
        { status: "ready", kind: "pdf" },
        { status: "ready", kind: "pdf" },
      ]),
    ).toEqual({ label: "Ready", tone: "success" })
  })

  it("any failed or unreadable file wins, even beside ready ones: Needs a look (danger)", () => {
    const needs = { label: "Needs a look", tone: "danger" }
    expect(
      courseStatus([
        { status: "ready", kind: "pdf" },
        { status: "failed", kind: "pdf" },
      ]),
    ).toEqual(needs)
    expect(
      courseStatus([
        { status: "uploaded", kind: "pdf" },
        { status: "unreadable", kind: "pdf" },
      ]),
    ).toEqual(needs)
  })

  it("anything else still to be read: Waiting to be read (info)", () => {
    const waiting = { label: "Waiting to be read", tone: "info" }
    expect(
      courseStatus([
        { status: "ready", kind: "pdf" },
        { status: "uploaded", kind: "pdf" },
      ]),
    ).toEqual(waiting)
    expect(courseStatus([{ status: "uploading", kind: "pdf" }])).toEqual(waiting)
  })

  it("a file being read right now: Reading… (info), not Waiting to be read", () => {
    const reading = { label: "Reading…", tone: "info" }
    expect(courseStatus([{ status: "processing", kind: "pdf" }])).toEqual(reading)
    expect(
      courseStatus([
        { status: "ready", kind: "pdf" },
        { status: "uploaded", kind: "pdf" },
        { status: "processing", kind: "pdf" },
      ]),
    ).toEqual(reading)
  })

  const NOW = Date.parse("2026-12-22T12:00:00Z")
  const madeAgo = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString()

  it("an upload that stopped over 6 hours ago needs a look; a younger one is still waiting", () => {
    expect(
      courseStatus(
        [
          { status: "ready", kind: "pdf" },
          { status: "uploading", kind: "pdf", created_at: madeAgo(6 * 60 + 1) },
        ],
        NOW,
      ),
    ).toEqual({
      label: "Needs a look",
      tone: "danger",
    })
    // A big video on a slow line can take over an hour: still going, not stopped.
    expect(courseStatus([{ status: "uploading", kind: "pdf", created_at: madeAgo(6 * 60 - 1) }], NOW)).toEqual({
      label: "Waiting to be read",
      tone: "info",
    })
  })

  // A Loom is read from the transcript Darren pastes; until then nothing reads it, and "Read files" skips it.
  const loom = (status: "uploaded" | "ready" | "failed") => ({ status, kind: "loom" as const })
  const pdf = (status: "uploaded" | "ready" | "failed" | "processing") => ({ status, kind: "pdf" as const })

  it("the only unread files are Looms with no transcript: Needs transcripts (warning)", () => {
    expect(courseStatus([pdf("ready"), loom("uploaded"), loom("uploaded")])).toEqual({
      label: "Needs transcripts",
      tone: "warning",
    })
  })

  it("one such Loom: Needs a transcript (warning)", () => {
    expect(courseStatus([pdf("ready"), loom("uploaded")])).toEqual({ label: "Needs a transcript", tone: "warning" })
  })

  it("an unread file that is not a Loom keeps Waiting to be read: Read files will read it", () => {
    expect(courseStatus([pdf("uploaded"), loom("uploaded")])).toEqual({ label: "Waiting to be read", tone: "info" })
  })

  it("a failed file wins over a Loom with no transcript", () => {
    expect(courseStatus([pdf("failed"), loom("uploaded")])).toEqual({ label: "Needs a look", tone: "danger" })
  })

  it("a file being read wins over a Loom with no transcript", () => {
    expect(courseStatus([pdf("processing"), loom("uploaded")])).toEqual({ label: "Reading…", tone: "info" })
  })

  it("a Loom that is ready or failed is not one that needs a transcript", () => {
    expect(courseStatus([loom("ready")])).toEqual({ label: "Ready", tone: "success" })
    expect(courseStatus([loom("failed")])).toEqual({ label: "Needs a look", tone: "danger" })
  })
})

describe("fileNeedsHim", () => {
  it("is a file he has to do something about", () => {
    for (const status of ["uploaded", "failed", "unreadable"] as const)
      expect(fileNeedsHim({ status, upload_stopped: false })).toBe(true)
    expect(fileNeedsHim({ status: "uploading", upload_stopped: true })).toBe(true)
  })

  it("is not a file that is ready, being read, or still uploading", () => {
    for (const status of ["ready", "processing", "uploading"] as const)
      expect(fileNeedsHim({ status, upload_stopped: false })).toBe(false)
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

describe("isWaitingToBeRead", () => {
  const NOW = Date.parse("2026-12-22T12:00:00Z")
  const at = (minutes: number) => new Date(NOW - minutes * 60_000).toISOString()

  it("counts an upload that is still going, and not one that stopped", () => {
    expect(isWaitingToBeRead({ status: "uploading", created_at: at(2 * 60) }, NOW)).toBe(true)
    expect(isWaitingToBeRead({ status: "uploading", created_at: at(6 * 60 - 1) }, NOW)).toBe(true)
    expect(isWaitingToBeRead({ status: "uploading", created_at: at(6 * 60 + 1) }, NOW)).toBe(false)
  })

  it("counts waiting and being read at any age, and not a file that is done or failed", () => {
    for (const status of ["uploaded", "processing"] as const) {
      expect(isWaitingToBeRead({ status, created_at: at(600) }, NOW)).toBe(true)
    }
    for (const status of ["ready", "failed", "unreadable"] as const) {
      expect(isWaitingToBeRead({ status, created_at: at(1) }, NOW)).toBe(false)
    }
    expect(isWaitingToBeRead({ status: "uploading" }, NOW)).toBe(true)
  })

  // Callers must not pass it straight to .filter: that hands it the row's index as `now`. They wrap it.
  it("uses the real clock when `now` is left out", () => {
    const old = { status: "uploading" as const, created_at: new Date(Date.now() - 7 * 3_600_000).toISOString() }
    expect(isWaitingToBeRead(old)).toBe(false)
  })
})
