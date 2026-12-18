import { describe, it, expect } from "vitest"
import { sayUnits } from "../study/say-units.js"

describe("sayUnits", () => {
  it.each([
    [
      "jogging up to 12 km/h, distance 1,000 m to 3,000 m",
      "jogging up to 12 kilometres an hour, distance 1,000 metres to 3,000 metres",
    ],
    [
      "at 18-21 km/h (70-85% max velocity), HSR 0 to 400 m",
      "at 18-21 kilometres an hour (70-85 percent max velocity), HSR 0 to 400 metres",
    ],
    ["speed in km/h", "speed in kilometres an hour"],
    ["Lift 1 kg, then 1.5 kg", "Lift 1 kilogram, then 1.5 kilograms"],
    ["Hold 30 s. Rest 2 min.", "Hold 30 seconds. Rest 2 minutes."],
    ["64Nm of force", "64 newton metres of force"],
    ["a 10-m sprint", "a 10-metre sprint"],
    ["60°/s, then 45° and 5 m/s", "60 degrees per second, then 45 degrees and 5 metres per second"],
    ["2 g/kg", "2 grams per kilogram"],
    ["12.5 +/- 15.6°", "12.5 plus or minus 15.6 degrees"],
    ["pain ≤2/10 and ≥ 90%", "pain at most 2/10 and at least 90 percent"],
    ["2×/week, 3 × 10, 5 sessions/week", "2 times per week, 3 times 10, 5 sessions per week"],
    ["superior and/or anterior", "superior and or anterior"],
    ["five pre/post tasks", "five pre and post tasks"],
    ["hamstring/quadriceps ratio", "hamstring to quadriceps ratio"],
    ["labrum, lat/teres major, clavicle/AC joint", "labrum, lat, teres major, clavicle, AC joint"],
  ])("%s is said: %s", (line, said) => {
    expect(sayUnits(line)).toBe(said)
    expect(sayUnits(said)).toBe(said)
  })

  it.each([
    "in her 30s and the 1990s",
    "1/3 of people, L4/L5 and C7-T1",
    "the S/I joint, N/A",
    "1RM at 8-12 reps",
    "see example.com/rehab",
    "vitamin D3 in 5 stages",
  ])("leaves alone: %s", (line) => {
    expect(sayUnits(line)).toBe(line)
  })
})
