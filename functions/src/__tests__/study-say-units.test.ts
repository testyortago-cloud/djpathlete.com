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
    ["3 sets of 10 reps/side", "3 sets of 10 reps per side"],
    ["8 reps/leg, 2 sets/arm", "8 reps per leg, 2 sets per arm"],
    ["20 kg/hand", "20 kilograms per hand"],
    ["3 sessions/month", "3 sessions per month"],
    ["20 mg/kg", "20 milligrams per kilogram"],
    ["180 foot strikes/min", "180 foot strikes per minute"],
    ["Hold 30 sec/side", "Hold 30 seconds per side"],
    ["30s/side, 10/side, 1 rep/side", "30 seconds per side, 10 per side, 1 rep per side"],
    ["10 slow controlled squats/leg", "10 slow controlled squats per leg"],
    ["5%/week and 12 hops/foot/day", "5 percent per week and 12 hops per foot per day"],
    ["2 g/kg/day", "2 grams per kilogram per day"],
    ["4 breaths/rep, 6 reps/set, 40 throws/session", "4 breaths per rep, 6 reps per set, 40 throws per session"],
    ["2 falls/year, 90 steps/minute, 3 bouts/hr", "2 falls per year, 90 steps per minute, 3 bouts per hour"],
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
    "labrum, lat/teres major, clavicle/AC joint",
    "internal/external rotation ratio",
    "2 weeks of shoulder/arm pain",
    "3 sets for the hips/leg and 2 arm/leg raises",
    "the rep/set scheme",
    "10 reps/position",
  ])("leaves alone: %s", (line) => {
    expect(sayUnits(line)).toBe(line)
  })
})
