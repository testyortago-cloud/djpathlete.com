// @vitest-environment node
import { describe, it, expect } from "vitest"
import { courseStatus } from "@/lib/study/course-status"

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

  it("anything else still in progress: Waiting to be read (info)", () => {
    const waiting = { label: "Waiting to be read", tone: "info" }
    expect(courseStatus([{ status: "ready" }, { status: "uploaded" }])).toEqual(waiting)
    expect(courseStatus([{ status: "uploading" }])).toEqual(waiting)
    expect(courseStatus([{ status: "processing" }])).toEqual(waiting)
  })
})
