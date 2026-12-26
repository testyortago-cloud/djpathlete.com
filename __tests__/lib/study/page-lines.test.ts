import { describe, expect, it } from "vitest"
import { joinPageLines } from "@/lib/study/page-lines"

/** As the PDF reader stores it: a line that wrapped on the slide keeps a space at its end. */
const page = (...lines: string[]) => lines.join("\n")

describe("the words of a page, as they are shown", () => {
  it("puts a bullet on its line, and a point back in one line", () => {
    expect(
      joinPageLines(
        page(
          "Serratus Anterior",
          "",
          "•",
          "Points of Attachment:",
          "",
          "– Medial border of scapula ",
          "",
          "(especially inferiorly)",
          "– Ribs 1-8/9",
          "•",
          "Actions:",
          "",
          "– Posterior Tilt (preserving ",
          "",
          "inferomedial angle of scapula’s ",
          "contact w/rib cage)",
          "– Upper: Contralateral Upper ",
          "",
          "Thoracic Rotation",
        ),
      ),
    ).toBe(
      page(
        "Serratus Anterior",
        "",
        "• Points of Attachment:",
        "",
        "– Medial border of scapula (especially inferiorly)",
        "– Ribs 1-8/9",
        "• Actions:",
        "",
        "– Posterior Tilt (preserving inferomedial angle of scapula’s contact w/rib cage)",
        "– Upper: Contralateral Upper Thoracic Rotation",
      ),
    )
  })

  it("joins a wrapped line after a full stop too, and keeps the paragraph after it apart", () => {
    expect(
      joinPageLines(
        page(
          "Timmons MK et al. J Shoulder Elbow ",
          "Surg. 2016 Apr;25(4):548-56. ",
          "",
          "“There was greater activity of upper trapezius (P < .001). ",
          "There was less of the ",
          "lower.”",
        ),
      ),
    ).toBe(
      page(
        "Timmons MK et al. J Shoulder Elbow Surg. 2016 Apr;25(4):548-56.",
        "",
        "“There was greater activity of upper trapezius (P < .001). There was less of the lower.”",
      ),
    )
  })

  it("joins a line that goes on in small letters, or in brackets, where the PDF kept no space", () => {
    expect(joinPageLines(page("• with shoulder impingement and glenohumeral", "instability"))).toBe(
      "• with shoulder impingement and glenohumeral instability",
    )
    expect(joinPageLines(page("– Supraglenoid", "", "tubercle"))).toBe("– Supraglenoid tubercle")
    expect(joinPageLines(page("presented with dyskinesis", "(static measure)."))).toBe(
      "presented with dyskinesis (static measure).",
    )
    expect(joinPageLines(page("It is stable.", "e.g. in a push-up"))).toBe(page("It is stable.", "e.g. in a push-up"))
  })

  it.each([
    ["a title and the text under it", page("Serratus Anterior", "The muscle holds the blade.")],
    ["two titles", page("No Two Shoulders Are Alike", "", "The Athlete’s Shoulder")],
    ["points of every kind", page("• One", "– Two", "- Three", "* Four", "✓ Five", "✅ Six", "\uf0a7 Seven", "•Eight")],
    ["numbered points", page("1. Ribs down", "2. Chin in", "3) Breathe")],
    ["two paragraphs", page("The first one ends here.", "", "The second one starts.")],
    ["one line", "Serratus Anterior"],
    ["nothing", ""],
  ])("leaves %s alone", (_what, text) => {
    expect(joinPageLines(text)).toBe(text)
  })

  it("starts a new point even where the line before it wrapped", () => {
    expect(joinPageLines(page("symptoms of ", "tendinopathy.  ", "•", "134 players ", "2. Next"))).toBe(
      page("symptoms of tendinopathy.", "• 134 players", "2. Next"),
    )
  })

  it("puts a number or another sign alone on its line with the text below it", () => {
    expect(joinPageLines(page("1.", "Ribs down", "\uf0b7", "", "Chin in", "-", "Breathe"))).toBe(
      page("1. Ribs down", "\uf0b7 Chin in", "- Breathe"),
    )
  })

  it("changes no word and no order", () => {
    const text = page("A ", "", "b", "•", "•", "C ", "", "", "D. ", "", "E", "–", "f ", "")
    const words = (t: string) => t.split(/\s+/).filter(Boolean)
    expect(words(joinPageLines(text))).toEqual(words(text))
  })
})
