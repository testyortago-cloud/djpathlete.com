import { describe, it, expect } from "vitest"
import { formatLoomTime, loomAtUrl, loomCitationLabel } from "@/lib/study/loom"

describe("loomAtUrl", () => {
  it("keeps the share id and the host, and adds ?t=", () => {
    expect(loomAtUrl("https://www.loom.com/share/abc123", 250)).toBe("https://www.loom.com/share/abc123?t=250")
    expect(loomAtUrl("https://loom.com/share/abc123", 0)).toBe("https://loom.com/share/abc123?t=0")
  })

  it("drops a query or fragment already on the link", () => {
    expect(loomAtUrl("https://www.loom.com/share/abc123?sid=xyz&t=9#top", 61)).toBe(
      "https://www.loom.com/share/abc123?t=61",
    )
  })

  it("cites an /embed/ link as the share page of the same id", () => {
    expect(loomAtUrl("https://www.loom.com/embed/abc123", 5)).toBe("https://www.loom.com/share/abc123?t=5")
  })

  it("answers null for anything that is not a Loom share link", () => {
    for (const url of [
      null,
      "",
      "not a url",
      "http://www.loom.com/share/abc123",
      "https://loom.com.evil.com/share/abc123",
      "https://www.loom.com/login",
      "https://www.loom.com/share/",
      "https://youtube.com/share/abc123",
    ]) {
      expect(loomAtUrl(url, 10)).toBeNull()
    }
  })
})

describe("formatLoomTime and loomCitationLabel", () => {
  it.each([
    [0, "0:00"],
    [9, "0:09"],
    [250, "4:10"],
    [3599, "59:59"],
    [3600, "1:00:00"],
    [3723, "1:02:03"],
    [250.7, "4:10"],
  ])("%s seconds → %s", (s, want) => {
    expect(formatLoomTime(s)).toBe(want)
  })

  it("labels a citation", () => {
    expect(loomCitationLabel(250)).toBe("Loom · 4:10")
  })
})
