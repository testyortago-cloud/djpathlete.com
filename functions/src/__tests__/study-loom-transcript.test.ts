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
    expect(parseLoomTranscript("59:58 Almost an hour.\n1:00:02 Past the hour.\n1:02:03\nStill going.")).toEqual([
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
    expect(parseLoomTranscript("0:00 One line.\n\n   \nAnother line.\n\n0:05\n\nNext part.")).toEqual([
      { start: 0, text: "One line. Another line." },
      { start: 5, text: "Next part." },
    ])
  })

  it("handles Windows line endings", () => {
    expect(parseLoomTranscript("Title\r\n0:00\r\nFirst.\r\n0:03 Second.\r\n")).toEqual([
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
