import { describe, it, expect } from "vitest"
import { fileKey, ownFiles } from "@/lib/study/own-files"

const ID = "0281766fa2d04bb788eaf19e65135184"

describe("fileKey", () => {
  it("is one for the same name and size, whatever the case or how a Mac writes an accent", () => {
    expect(fileKey({ name: "Neck.PDF", size: 10 })).toBe(fileKey({ name: "neck.pdf", size: 10 }))
    expect(fileKey({ name: "Caf\u00e9.pdf", size: 10 })).toBe(fileKey({ name: "Cafe\u0301.pdf", size: 10 }))
    expect(fileKey({ name: "neck.pdf", size: 10 })).not.toBe(fileKey({ name: "neck.pdf", size: 11 }))
  })

  it("is one for every link to a Loom", () => {
    const keys = [
      `https://www.loom.com/share/${ID}`,
      `https://loom.com/embed/${ID}?sid=1234`,
      `https://www.loom.com/share/Shoulder-rehab-${ID}#t=10`,
    ].map((url) => fileKey({ url }))
    expect(new Set(keys).size).toBe(1)
    const others = [
      "share/abc",
      "share/abd",
      `share/folder/${ID.replace("0", "1")}`,
      `share/folder/${ID.replace("0", "2")}`,
    ]
    expect(new Set([...others.map((o) => fileKey({ url: `https://www.loom.com/${o}` })), ...keys]).size).toBe(5)
  })
})

it("says which course each file is in, and leaves out an upload that never finished", () => {
  const file = { course_id: "c1", source_url: null, status: "ready" as const }
  const own = ownFiles(
    [
      { ...file, original_name: "a.pdf", size_bytes: 1 },
      { ...file, original_name: "half.pdf", size_bytes: 1, status: "uploading" },
      { ...file, original_name: "My Loom", size_bytes: null, source_url: `https://www.loom.com/share/${ID}` },
    ],
    [{ id: "c1", title: "Shoulder" }],
  )
  expect(own).toEqual({
    [fileKey({ name: "a.pdf", size: 1 })]: "Shoulder",
    [fileKey({ url: `https://www.loom.com/share/${ID}` })]: "Shoulder",
  })
})
