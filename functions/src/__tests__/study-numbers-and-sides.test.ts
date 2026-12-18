import { describe, it, expect } from "vitest"
import { saysNewNumberOrSide } from "../study/numbers-and-sides.js"

const stops = (line: string, ...passages: string[]) => saysNewNumberOrSide(line, passages)

describe("a number that is in the passages, however it is written", () => {
  it.each([
    ["Hold for 30-60 seconds.", "Hold 30–60 s"],
    ["Hold for 30 to 60 seconds.", "Hold 30—60 s"],
    ["Walk 1,000 m to 12,500 m.", "Walk 1000 m → 12500 m"],
    ["Walk 1000 m.", "Walk 1,000 m"],
    ["Walk 10,000 steps.", "Walk 10k steps"],
    ["Do 3x10.", "3 × 10"],
    ["Do 3 sets.", "3× a day"],
    ["Use 0.5 kg.", "Use .5 kg"],
    ["Use .5 kg.", "Use 0.50 kg"],
    ["Use 1.5 kg.", "Use 1½ kg"],
    ["Use 2.5 kg.", "Use two and a half kilos"],
    ["Do 2 sets.", "Do two sets."],
    ["Do two sets.", "Do 2 sets."],
    ["Do it twice a week.", "2x per week"],
    ["Do it 2 times a week.", "twice weekly"],
    ["Rest 25 seconds.", "Rest twenty-five seconds."],
    ["Rest for one hundred and twenty seconds.", "Rest 120 s."],
    ["Walk 1,200 m.", "Walk one thousand two hundred metres."],
    ["It is seen in 1/500 people.", "seen in 1 in 500 people"],
    ["It is seen in 1 in 500 people.", "1/500"],
    ["2/3 of people improve.", "Two thirds of people improve."],
    ["It attaches to the 1st rib.", "the first rib"],
    ["It attaches to the first rib.", "the 1st rib"],
    ["It attaches at C1-C4.", "C1–C4"],
    ["It attaches at C5-C6.", "C5-6"],
    ["It attaches from C 1 to C 4.", "C1-C4"],
    ["It attaches from C5 to 6.", "C5-C6"],
    ["Test an 8RM and a 1RM.", "8 RM, then 1 repetition maximum"],
    ["Keep pain at 2/10 or less.", "Pain ≤2/10"],
    ["Aim for 70°.", "70 degrees"],
    ["Smith (2015) found it.", "Smith et al. J Test. 2015;24(2):1-9"],
    ["Rest for 10.", "Rest 10."],
  ])("lets through %j from %j", (line, passage) => expect(stops(line, passage)).toBe(false))
})

describe("a number that is not in the passages", () => {
  it.each([
    ["Hold for 30-90 seconds.", "Hold 30-60 seconds."],
    ["Walk 10,000 m.", "Walk 1,000 m."],
    ["Use 0.5 kg.", "Use 5 kg."],
    ["Use 5 kg.", "Use 0.5 kg."],
    ["Use 1.5 kg.", "Use 1 kg for 5 days."],
    ["It attaches at C1-C5.", "C1-C4"],
    ["It attaches at T4.", "C4"],
    ["Do 6 sets.", "C6"],
    ["Test a 10RM.", "8RM"],
    ["It attaches to the 2nd rib.", "the 1st rib, held for a 30 second count"],
    ["Keep pain at 4/10 or less.", "Pain ≤2/10"],
    ["Rest for fifteen seconds.", "Rest 12 seconds."],
    // A small number in words is a dose when a unit follows it.
    ["Do four sets.", "Do 3 sets."],
    ["Do four to six slow reps.", "Do 3 to 6 reps."],
    ["Do it twice a week.", "Do it 3 times a week."],
    ["Smith (2016) found it.", "Smith et al. 2015"],
  ])("stops %j from %j", (line, passage) => expect(stops(line, passage)).toBe(true))
})

describe("what a right line may say that its passage does not write", () => {
  it.each([
    ["The checklist asks four questions.", "Pain? Strength? Speed? Sport?"],
    ["One finding is a stiff hip.", "Stiff hip"],
    ["Rest for one minute.", "Rest a minute."],
    ["First move the rib cage, then the second part.", "Move the rib cage"],
    ["Two thirds of the list is about load.", "Load"],
  ])("lets through %j", (line, passage) => expect(stops(line, passage)).toBe(false))

  it("stops a count in digits, even one of things the passage lists", () => {
    expect(stops("The checklist asks 4 questions.", "Pain? Strength? Speed? Sport?")).toBe(true)
  })
})

describe("sides", () => {
  it.each([
    ["Stretch the left hip.", "Stretch the hip."],
    ["Stretch the left hip.", "Stretch the right hip."],
    ["Load the right lower leg.", "Load the left lower leg."],
    ["Stand on the right gluteus medius side.", "Stand on it."],
    ["The pain is right-sided.", "The pain is left-sided."],
    ["Turn the head to the right.", "Turn the head to the left."],
    ["Test left and right.", "Test the right hip."],
    ["Do it bilaterally.", "Do it."],
    ["Do a unilateral press.", "Do a bilateral press."],
    ["It gives ipsilateral rotation.", "Contralateral rotation"],
    ["It gives contralateral rotation.", "Ipsilateral rotation"],
  ])("stops %j from %j", (line, passage) => expect(stops(line, passage)).toBe(true))

  it.each([
    ["Stretch the left hip.", "LEFT hip stretch"],
    ["Stretch the left hip.", "L hip stretch"],
    ["Do it bilaterally.", "Bilateral"],
    ["Do a bilateral squat.", "Squat on both legs"],
    ["Do a unilateral press.", "1-arm press"],
    ["Do a unilateral squat.", "Single leg squat"],
    ["It gives ipsilateral rotation.", "rotation to the same side"],
    ["It gives contralateral rotation.", "rotation to the opposite side"],
    ["Raise the contralateral arm.", "Raise the other arm"],
  ])("lets through %j from %j", (line, passage) => expect(stops(line, passage)).toBe(false))

  it.each([
    "Pick the right exercise.",
    "Pick the right hip exercise.",
    "Start right after the warm-up.",
    "Go right back to the first stage.",
    "Use the right muscles at the right time.",
    "Get it right.",
    "Nothing is left out.",
    "The muscle is left untreated.",
    "With two weeks left, reduce the load.",
  ])("lets through an unclear word: %j", (line) => expect(stops(line, "Two weeks.")).toBe(false))
})

describe("where something stands in a picture is not a side of the body", () => {
  it.each([
    "A small logo appears in the bottom right corner of the slide.",
    "Two photos. The right photo shows a squat.",
    "Small logo at the lower-right.",
    "On the right, a man does a squat.",
    "On the right is a photo of a squat.",
    "A shelf stands on the right side of the image.",
    "From left to right: three people who squat.",
    "A large muscle on the viewer's right side is red.",
  ])("stops a right hip that is only in %j", (passage) => expect(stops("Load the right hip.", passage)).toBe(true))

  it.each([
    "Logo in the bottom left corner. He stands on his right leg.",
    "The upper right arm is raised.",
    "Lean to the right.",
    "Pain on the right side.",
    "On the right leg, do a squat.",
  ])("still finds the side in %j", (passage) => expect(stops("Load the right hip.", passage)).toBe(false))
})

it("looks in every passage the line cites", () => {
  const line = "Do 3 sets on the left leg."
  expect(stops(line, "3 sets", "the left leg")).toBe(false)
  expect(stops(line, "3 sets")).toBe(true)
  expect(stops(line, "the left leg")).toBe(true)
})
