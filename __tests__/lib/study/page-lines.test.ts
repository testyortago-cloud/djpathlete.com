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

  // Two lines, so that the space at the end of the first one counts: without the sign they are one sentence.
  it.each([
    ..."•‣✓✅◦▪\uf0a7".split(/(?:)/u),
    ..."–—−-*·o".split("").map((sign) => `${sign} `),
    ...["1. ", "12) ", "a. ", "b) ", "(1) ", "(c) "],
  ])("takes %j for the start of a new point, after a line that wrapped too", (sign) => {
    const [wraps, more] = ["Keep the blade on the ", "rib cage all the way"]
    expect(joinPageLines(page(wraps, more))).toBe("Keep the blade on the rib cage all the way")
    expect(joinPageLines(page(wraps, sign + more))).toBe(page("Keep the blade on the", sign + more))
    expect(joinPageLines(page(sign.trim(), "Rib cage down"))).toBe(`${sign.trim()} Rib cage down`)
  })

  describe("of a handout made in Word, where the space at the end of a line says nothing", () => {
    it("stay as they are when every line has one", () => {
      const lines = [
        "Weeks 1-4: Rest and Healing",
        "Sling: at all times",
        "Supine passive ER to 30 deg",
        "Codmans",
        "Goals",
      ]
      expect(joinPageLines(lines.join(" \n"))).toBe(page(...lines))
    })

    it("stay as they are when an empty line is a space too", () => {
      expect(joinPageLines(page("Weeks 1-4 ", " ", "Sling Immobilizer ", "Rest"))).toBe(
        page("Weeks 1-4", "", "Sling Immobilizer", "Rest"),
      )
    })

    it("are still joined where a sentence goes on in small letters", () => {
      expect(joinPageLines(page("Many factors influence the ", "outcome of a repair. ", " ", "Goals "))).toBe(
        page("Many factors influence the outcome of a repair.", "", "Goals"),
      )
    })
  })

  it("does not run a short line into the next one where the page has far longer lines", () => {
    const long = "Passive shoulder motion is essential, unless specifically restricted by the note"
    expect(joinPageLines(page("Goals ", "Protect the repair", long, "Precautions ", "Sling use at all times"))).toBe(
      page("Goals", "Protect the repair", long, "Precautions", "Sling use at all times"),
    )
    // Long enough that the next word had no room.
    expect(joinPageLines(page(`${long} `, "Emphasize it"))).toBe(`${long} Emphasize it`)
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
