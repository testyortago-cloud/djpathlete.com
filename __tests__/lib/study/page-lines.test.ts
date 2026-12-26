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

  // They ran into one line, like a sentence that wrapped: "Rotator cuff supraspinatus infraspinatus teres minor".
  describe("that are labels under each other, in small letters", () => {
    it.each([
      ["alone", page("supraspinatus", "infraspinatus", "teres minor")],
      ["under a title", page("Rotator cuff", "supraspinatus", "infraspinatus", "teres minor", "subscapularis")],
      ["with room between them", page("Rotator cuff", "", "supraspinatus", "", "infraspinatus")],
      ["after a point", page("• Test all four", "abduction", "external rotation", "lift")],
      ["what he calls out to an athlete", page("Cues", "ribs down", "chin in", "chest up", "elbows out")],
      [
        "the cells of a table",
        page("Muscle", "origin", "insertion", "nerve", "Serratus", "ribs", "scapula", "long thoracic"),
      ],
      ["with a sign of what it is", page("pain (night)", "weakness (arm)")],
    ])("stay apart: %s", (_what, text) => {
      expect(joinPageLines(text)).toBe(text)
    })

    it.each([
      ["a line of more than three words", ["The blade tilts", "back far enough today", "arm stays high"]],
      ["a small word at the end of a line", ["Lower trapezius", "lower part of", "every shoulder blade"]],
      ["a small word at the end of the line above", ["Held in place by the", "bicipital", "groove"]],
      ["a small word at the start of a line", ["Upper trapezius", "activity", "during elevation"]],
      ["a comma", ["Supraspinatus,", "infraspinatus,", "teres minor"]],
      ["a dash", ["Protects the vessels –", "often pressed", "later torn"]],
      ["a slash", ["Decelerator/", "accelerator/", "stabilizer"]],
      ["a full stop", ["The blade tilts", "back", "slowly."]],
    ])("are not what these are, a sentence in a narrow box, by %s", (_what, lines) => {
      expect(joinPageLines(page(...lines))).toBe(lines.join(" "))
    })

    // A PDF often keeps the bullet on a line of its own.
    it.each(["•", "–", "o", "1."])("nor are the lines of one point, under a %s alone on its line", (sign) => {
      expect(joinPageLines(page(sign, "weak lower", "trapezius", sign, "tight pec", "minor"))).toBe(
        page(`${sign} weak lower trapezius`, `${sign} tight pec minor`),
      )
    })

    it("nor is one line in small letters", () => {
      expect(joinPageLines(page("Crucial Prerequisites", "to Shoulder Simplicity", "Two"))).toBe(
        page("Crucial Prerequisites to Shoulder Simplicity", "Two"),
      )
      expect(joinPageLines(page("Supraglenoid", "tubercle"))).toBe("Supraglenoid tubercle")
    })

    it("nor where the PDF says that a line wrapped", () => {
      expect(joinPageLines(page("Medial border ", "scapula ", "winging"))).toBe("Medial border scapula winging")
      // Two of his slides: only the second line kept its space.
      expect(joinPageLines(page("– Supraglenoid", "", "tubercle/superior ", "labrum"))).toBe(
        "– Supraglenoid tubercle/superior labrum",
      )
      expect(joinPageLines(page("– Extend/Rotate/Lat", "", "erally Flex upper ", "cervical segments/head"))).toBe(
        "– Extend/Rotate/Lat erally Flex upper cervical segments/head",
      )
    })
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
