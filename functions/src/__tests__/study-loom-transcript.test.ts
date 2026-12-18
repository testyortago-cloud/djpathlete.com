import { describe, it, expect } from "vitest"
import { parseLoomTranscript } from "../study/loom-transcript.js"

// Made-up, neutral sentences. Never course content.
describe("parseLoomTranscript", () => {
  it("reads a time alone on a line, with the words on the next lines", () => {
    expect(
      parseLoomTranscript("0:00\nHello and welcome.\n0:07\nToday we look at a chart.\nIt has three columns."),
    ).toEqual([
      { start: 0, text: "Hello and welcome." },
      { start: 7, text: "Today we look at a chart. It has three columns." },
    ])
  })

  it("reads a time and its words on one line", () => {
    expect(parseLoomTranscript("0:04 The weather is mild.\n12:30 The bus is late.")).toEqual([
      { start: 4, text: "The weather is mild." },
      { start: 750, text: "The bus is late." },
    ])
  })

  it("reads h:mm:ss", () => {
    expect(parseLoomTranscript("59:58 Almost an hour.\n1:00:02 Past the hour.\n1:02:03 Still going.")).toEqual([
      { start: 3598, text: "Almost an hour." },
      { start: 3602, text: "Past the hour." },
      { start: 3723, text: "Still going." },
    ])
  })

  it("drops the lines before the first time (Loom's title and the word Transcript)", () => {
    expect(parseLoomTranscript("A short video title\nTranscript\n0:01 First words here.")).toEqual([
      { start: 1, text: "First words here." },
    ])
  })

  it("joins lines with no time to the segment before, and ignores blank lines", () => {
    expect(parseLoomTranscript("0:00\nOne line.\n\n   \nAnother line.\n\n0:05\n\nNext part.")).toEqual([
      { start: 0, text: "One line. Another line." },
      { start: 5, text: "Next part." },
    ])
  })

  it("handles Windows line endings", () => {
    expect(parseLoomTranscript("Title\r\n0:00\r\nFirst.\r\n0:03\r\nSecond.\r\n")).toEqual([
      { start: 0, text: "First." },
      { start: 3, text: "Second." },
    ])
  })

  it("keeps a time that goes backwards as text", () => {
    expect(parseLoomTranscript("0:10 Start here.\n0:20 Then this.\n0:15 as I said earlier.\n0:30 The end.")).toEqual([
      { start: 10, text: "Start here." },
      { start: 20, text: "Then this. 0:15 as I said earlier." },
      { start: 30, text: "The end." },
    ])
  })

  it("times alone on their lines: a later time inside the words is text, and every real time survives", () => {
    const text =
      "0:00\nHello.\n0:20\nWe have a\n10:30 session today.\n0:40\nNext.\n5:00\nMiddle.\n9:00\nEnd.\n11:00\nBye."
    expect(parseLoomTranscript(text)).toEqual([
      { start: 0, text: "Hello." },
      { start: 20, text: "We have a 10:30 session today." },
      { start: 40, text: "Next." },
      { start: 300, text: "Middle." },
      { start: 540, text: "End." },
      { start: 660, text: "Bye." },
    ])
  })

  it("times in front of the words: a time that jumps ahead is text when the next times go back below it", () => {
    const text = "0:00 Hello.\n0:20 We have a\n10:30 session today.\n0:40 Next.\n5:00 Middle.\n9:00 End.\n11:00 Bye."
    expect(parseLoomTranscript(text)).toEqual([
      { start: 0, text: "Hello." },
      { start: 20, text: "We have a 10:30 session today." },
      { start: 40, text: "Next." },
      { start: 300, text: "Middle." },
      { start: 540, text: "End." },
      { start: 660, text: "Bye." },
    ])
  })

  it("a false time on the last line is text when times stand alone", () => {
    expect(parseLoomTranscript("0:00\nHello.\n0:20\nSee you at the\n10:30 session.")).toEqual([
      { start: 0, text: "Hello." },
      { start: 20, text: "See you at the 10:30 session." },
    ])
  })

  it("known limit: in the one-line layout a later time on the last line cannot be told from a real one", () => {
    const starts = (t: string) => parseLoomTranscript(t).map((s) => s.start)
    expect(starts("0:00 Hello.\n0:20 See you at the\n10:30 session.")).toEqual([0, 20, 630])
    // An earlier time on the last line is still text.
    expect(starts("0:00 Hello.\n0:20 As I said at\n0:10 in the video.")).toEqual([0, 20])
  })

  it("does not read 7:75 as a time", () => {
    expect(parseLoomTranscript("0:01 Begin.\n7:75 is not a time.")).toEqual([
      { start: 1, text: "Begin. 7:75 is not a time." },
    ])
  })

  it("finds nothing in text with no times", () => {
    expect(parseLoomTranscript("Just some words.\nAnd more words.")).toEqual([])
    expect(parseLoomTranscript("")).toEqual([])
  })
})
