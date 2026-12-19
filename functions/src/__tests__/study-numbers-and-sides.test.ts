import { describe, it, expect } from "vitest"
import { losesTheChange, saysNewNumberOrSide } from "../study/numbers-and-sides.js"

const stops = (line: string, ...passages: string[]) => saysNewNumberOrSide(line, passages)
const loses = (line: string, ...passages: string[]) => losesTheChange(line, passages)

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
    "A clock at the top right and a man who squats.",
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

describe("the same thing in another notation", () => {
  it.each([
    ["It attaches at C5-C6.", "C5/6"],
    ["It attaches at L4-L5.", "L4/5"],
    ["It attaches at C5/6.", "C5-C6"],
    ["Start phase 2.", "Phase II"],
    ["It is a grade 3 tear.", "Grades II and III"],
    ["Start phase II.", "Phase 2"],
    ["Start phase 2.", "The second phase"],
    ["It attaches to the 11th rib.", "the eleventh rib"],
    ["Cut 2/3 of the load.", "Cut two thirds of the load"],
    ["Rest for 60 seconds.", "Rest 1 minute"],
    ["Rest for 60 to 120 seconds.", "Rest 1-2 min"],
    ["Rest for 1 minute.", "Rest 60 s"],
    ["Do 20 reps.", "20¹ reps"],
    ["Do 3x10.", "3 sets x10"],
    ["Start at -5 degrees.", "From −5° to 10°"],
    ["Start at minus 5 degrees.", "From -5°"],
    ["Do 3 sets.", "-3 sets"],
    ["It was 12 plus or minus 5 degrees.", "12 +/- 5°"],
    ["Walk ~5 minutes.", "Walk 5 minutes"],
    ["Move from 10 to 15 degrees.", "10 -15 degrees"],
    ["Do a bilateral squat.", "Double-leg squat"],
    ["Do a bilateral squat.", "Two-leg squat"],
    ["Load the ipsilateral hip.", "Load the same hip"],
    ["Test left and right.", "Test both sides"],
    ["Test left and right.", "Bilateral test"],
    ["Load the right hip.", "Rt hip"],
    ["Shift from left to right.", "Shift from left to right."],
  ])("lets through %j from %j", (line, passage) => expect(stops(line, passage)).toBe(false))
})

describe("what only looks like the number", () => {
  it.each([
    ["Do 2 sets.", "Hold a few seconds."],
    ["Do 2 sets.", "60 degrees per second"],
    ["Do 2 sets.", "60 degrees/second"],
    ["Do 2 sets.", "The second photo"],
    ["Do 2 sets.", "CO2"],
    ["Do 2 sets.", "VO2 max"],
    ["Do 4 sets.", "Quarter squat"],
    ["Do 3 sets.", "A third of people"],
    ["Do 3 sets.", "www.example3.com"],
    ["Use a 5 kg weight.", "Version v1.5"],
    ["See rule #4.", "Rule 3"],
    ["Rest for 90 seconds.", "Rest 1 minute"],
    ["Do 60 sets.", "Rest 1 minute"],
    ["Start at -5 degrees.", "5 degrees"],
    ["Hold for 5 s.", "The fifth rib"],
    ["Add 5%.", "The fifth rib"],
    ["Take 5 g.", "The fifth rib"],
    ["Do 3x10.", "The third rib, 10 reps"],
    ["Do 3 × 10.", "The third rib, 10 reps"],
    ["Bend to 10°.", "The tenth rib"],
    ["Walk 3 miles.", "The third rib"],
    // The letter of a vertebra goes over a slash, never over a comma or "and".
    ["It attaches at C3.", "C4, 3 sets"],
    ["It attaches at C2.", "The second photo"],
    ["It attaches at C3.", "C4 and 3 sets"],
  ])("stops %j from %j", (line, passage) => expect(stops(line, passage)).toBe(true))

  it("still finds the 3 of C4, 3 sets", () => expect(stops("Do 3 sets.", "C4, 3 sets")).toBe(false))
})

it.each([
  "Carry ten kg.",
  "Hold for four breaths.",
  "Do two heavy sets.",
  "Do eight per side.",
  "Do eight each side.",
  "Do four or more sets.",
])("sees a dose in %j", (line) => expect(stops(line, "Do 3 sets.")).toBe(true))

describe("a right that may mean correct", () => {
  it.each([
    "Find the right hand placement.",
    "Find the right foot pressure.",
    "Pick the right knee brace.",
    "Get the right chest expansion.",
  ])("lets through %j", (line) => expect(stops(line, "Placement matters.")).toBe(false))

  it.each([
    "The right hip is stiff.",
    "Load the right hip, then rest.",
    "Put the right foot on the box.",
    "The right foot does not move.",
  ])("stops %j", (line) => expect(stops(line, "Load it.")).toBe(true))
})

describe("a side of the body beside words about place", () => {
  it.each([
    ["The right diaphragm is larger.", "On the right, the diaphragm is larger."],
    ["The left hip sits higher.", "On the left the hip sits higher."],
    ["Pain on the right side.", "Pain in the lower right side."],
  ])("lets through %j from %j", (line, passage) => expect(stops(line, passage)).toBe(false))
})

describe("a passage is read generously", () => {
  it.each([
    ["It attaches to ribs 5-12.", "5th-12th ribs"],
    ["Ribs 11 and 12 float.", "The 11th and 12th ribs float"],
    ["Rest in weeks 2 to 4.", "2nd to 4th week: rest"],
    ["Phases 2 and 3 add load.", "The second and third phase add load"],
    ["Tape metatarsal 5.", "5th metatarsal: tape"],
    ["Run in month 3.", "3rd month: run"],
    ["Rest after set 2.", "Rest after the second set"],
    ["Add load in session 2.", "Second session: add load"],
    ["Grades 2-5 are weak.", "Grades II-V are weak"],
    ["Stay at RPE 8.", "RPE8"],
    ["Stay at RPE 7 to 8.", "RPE7-8"],
    ["Start in week 4.", "Week4"],
    ["Do 10 reps.", "Reps10"],
    ["Hold 30 seconds.", "Hold30s"],
    ["Give IV fluids.", "Intravenous fluids"],
    ["Rest –30 seconds.", "Rest 30 seconds"],
    ["Breathe into the left side.", "Breathe into the left half of the chest"],
    ["Test the VO2 max.", "VO 2 max"],
    ["It clears CO2.", "Clears CO 2"],
    ["It carries O2.", "Carries O 2"],
  ])("lets through %j from %j", (line, passage) => expect(stops(line, passage)).toBe(false))

  it("but an IV is no 4", () => expect(stops("Do 4 sets.", "IV fluids")).toBe(true))
})

describe("rehab shorthand", () => {
  it.each([
    ["Ribs 1 and 2 lift in a pump handle motion.", "1st & 2nd ribs - pump handle"],
    ["Ribs 8 to 10 open like a bucket handle.", "8th-10th ribs: bucket handle"],
    ["The muscle attaches from T7 to T12.", "Attach: T7-12"],
    ["The disc at L5-S1 is affected most.", "L5/S1 disc most common"],
    ["Check the joints at C1 and C2.", "C1/2 joints: check"],
    ["Start running in week 6.", "Wk6: start run"],
    ["Weeks 4 to 8 are for strength.", "4-8wks strength"],
    ["The first phase lasts 2 weeks.", "Phase1 (2wks)"],
    ["Phase 3 adds jumps.", "PHASE III: + jumps"],
    ["Grade 1 and 2 strains heal fastest.", "Gr I/II strains heal quickest"],
    ["A grade 2 sprain needs 4 to 6 weeks.", "Grade II sprain 4-6/52"],
    ["Keep the effort at RPE 7 or 8.", "@RPE7/8"],
    ["Work at an RPE of 6.", "3x8 @6RPE"],
    ["Lower for 3 seconds, pause for 1 and lift for 1.", "Tempo 3-1-1"],
    ["Do three sets of twelve reps.", "3x12"],
    ["Do 4 sets of 6 to 8 reps.", "4x6-8reps"],
    ["Do 2 to 3 sets of 15 on each leg.", "2-3x15ea leg"],
    ["Work at 80 to 85% of 1RM.", "@80-85%1RM"],
    ["Add 5% each week.", "+5%/wk"],
    ["Raise the arm to 120 degrees.", "Shoulder flex to 120deg"],
    ["Extension goes from -10 degrees to 0.", "Ext –10° to 0°"],
    ["Bend the knee between 30 and 60 degrees.", "Knee flex30-60°"],
    ["Carry a 24 kg kettlebell for 40 m.", "KB24kg carry 40m"],
    ["Start with a 10 lb plate.", "10lb plate to start"],
    ["Rest for 90 seconds between sets.", "Rest1.5min btw sets"],
    ["Hold for 45 seconds, 5 times.", "5x45sec holds"],
    ["Train it 3 times a week for 12 weeks.", "3x/wk x12wks"],
    ["The fifth metatarsal and toe 1 take the load.", "Load: MT5 + 1st toe"],
  ])("lets through %j from %j", (line, passage) => expect(stops(line, passage)).toBe(false))
})

it("looks in every passage the line cites", () => {
  const line = "Do 3 sets on the left leg."
  expect(stops(line, "3 sets", "the left leg")).toBe(false)
  expect(stops(line, "3 sets")).toBe(true)
  expect(stops(line, "the left leg")).toBe(true)
})

describe("a change given as the whole amount", () => {
  it.each([
    // "By" and the number, after a change word.
    ["The slip was 4 mm.", "The slip increased by an average of 4 mm after the run."],
    ["The bone moves upward by an average of 4 mm.", "The slip increased by an average of 4 mm."],
    ["Rest for 30 s between sets.", "Shorten the rest by 30 s each week."],
    ["Run 5 km each week.", "Increase your distance by 5 km each week."],
    ["Walk 10% of the distance each week.", "Increase total walking distance by 10–15% per week"],
    ["Grip strength was 20%.", "Grip strength fell by 20% in the cast."],
    ["Pain was 3 points.", "Pain dropped by 3 points."],
    ["The space was 50% to 60%.", "It can reduce the space by 50% to 60%."],
    // The range in brackets right after it.
    ["The slip was 2 to 7 mm.", "The slip increased by an average of 4 mm (range, 2–7 mm) after the run."],
    ["The slip was 2 to 7 mm.", "The slip increased by 4 mm (2–7 mm)."],
    // An amount for every session or week.
    ["Walk 200 to 300 m per session.", "Distance 1,000 m → 2,000 m. Increase 200 – 300 m per session."],
    ["Squat with 5 kg each week.", "• Load: add 5 kg per week"],
    ["Squat with 5 kg each week.", "• Load: add 5 kg/wk\n• Single leg later"],
    ["Hold it for 10 s.", "Add 10 s every 2 weeks until 60 s."],
    // "Longer than" and the like.
    ["A full tear takes 9 days.", "Full tears take 9 days longer than partial tears"],
    ["The score was 9 points.", "The score was 9 points higher than with usual care"],
    // Beside the noun.
    ["The arm moved 60%.", "There was a 60% reduction in movement"],
    ["The arm moved 60%.", "We saw a reduction of 60%."],
    ["The space was 5%.", "This may be a 5% to 30% reduction in space"],
    ["The space was 30%.", "This may be a 5% to 30% reduction in space"],
    // An exercise, not a change.
    ["Do calf raises with 5 kg each week.", "Add 5 kg each week."],
  ])("leaves out %j from %j", (line, passage) => expect(loses(line, passage)).toBe(true))

  it.each([
    "Add 300 m per session.",
    "Each session is 300 m longer than the last.",
    "The distance goes up 300 m a session.",
    "The distance rises 300 m from session to session.",
    "Do 300 m more in every session.",
    "Do an extra 300 m per session.",
    "Put 300 m on top of it each session.",
    "Progress by 300 m per session.",
    "Go further by 300 m per session.",
    "Grow the distance 300 m at a time.",
    "Run in steps of 300 m.",
    "Raise the distance 300 m each session.",
    "The sessions differ by 300 m.",
    "The sessions are 300 m apart.",
    "Each session goes 300 m beyond the previous one.",
    "Extend each run by 300 m.",
    "The distance advances 300 m a session.",
    "Each session is 300 m above the one before.",
    "The last session was 300 m below this one.",
    "Run 300 m; that is the gain of each session.",
  ])("lets through %j, which says that it is a change", (line) =>
    expect(loses(line, "Increase 300 m per session.")).toBe(false),
  )

  it.each([
    ["The other side is 9 points ahead.", "9 points higher than the weak side"],
    ["Movement was down 60%.", "A 60% reduction in movement"],
    ["The brace blunts and restricts movement by 60%.", "A 60% reduction in movement"],
    ["The slip rose 4 mm. The range was 2 to 7 mm.", "The slip increased by 4 mm (range, 2-7 mm)"],
    ["Step with a rhythm 10% above normal.", "Increase the rhythm by 10%"],
    [
      "A 10% quicker rhythm has been shown to cut the load by 20%.",
      "A 10% increase in rhythm gives a 20% reduction in load",
    ],
    [
      "With a rhythm 10% above normal, the load is 20% lower.",
      "A 10% increase in rhythm gives a 20% reduction in load",
    ],
    ["Pain relief was 2 points.", "Pain decreased by 2 points"],
    ["The drill prevents about 51% of falls.", "The drill: 51% reduction in falls"],
    ["The drill protects against 51% of falls.", "The drill: 51% reduction in falls"],
    ["The drill avoids 51% of falls.", "The drill: 51% reduction in falls"],
    ["Each day in bed costs 1 to 3% of strength.", "Strength decreases by 1-3% per day"],
    ["The cast wastes 3% of the muscle.", "Muscle decreases by 3%"],
    ["Swelling of 1 cm is a warning sign.", "Warning sign: increase of 1 cm in girth"],
    ["Training brings back 10°.", "The angle improved by 10°"],
    ["The stretch helps the angle by 10°.", "10° improvement in the angle after the stretch"],
    ["The stretch gives 10°.", "10° improvement in the angle after the stretch"],
    // One change word speaks for every amount of the line, also across a ";".
    ["There was a 4 mm and a 2 mm increase.", "The slip increased by 4 mm. The tilt increased by 2 mm."],
    ["They rose by 4 mm and by 2 mm.", "The slip increased by 4 mm. The tilt increased by 2 mm."],
    [
      "The heavy group had a 12% increase and the light group had 6%.",
      "Heavy: 12% increase in strength, light: 6% increase in strength",
    ],
    [
      "The light group had 6% and the heavy group a 12% increase.",
      "Heavy: 12% increase in strength, light: 6% increase in strength",
    ],
    [
      "Gains were 12% with heavy loads; light loads gave 6%.",
      "Strength increased by 12% in the heavy and by 6% in the light group",
    ],
    ["Every 10° of lean gives a 6% reduction in load.", "Each 10° increase in lean gives a 6% reduction in load"],
  ])("lets through %j from %j: other words for the change", (line, passage) => expect(loses(line, passage)).toBe(false))

  it.each([
    // Whole amounts, with a change beside them.
    ["Walk 1,000 m to 2,000 m.", "Distance 1,000 m → 2,000 m. Increase 200 m per session."],
    ["Walk 6,000 to 8,000 m.", "Increase the distance from 6,000 to 8,000 m"],
    ["Walk 8,000 m.", "Increase the distance to 8,000 m"],
    ["Do 4 sets.", "Increase 3 sets to 4 sets"],
    ["Squat with 5 kg per week.", "Increase 3 kg to 5 kg per week"],
    ["The space is 2 to 14 mm.", "This is a 6% reduction in the space, which is 2 to 14 mm"],
    ["The space is 14 mm.", "The space fell by 6%. It is 14 mm wide."],
    ["Scores went from 14 to 16.", "Training improved scores from 14 to 16"],
    // One place gives it as the whole amount.
    ["Walk 500 m.", "Walk 500 m. Increase 500 m per session."],
    // An amount that is put on, or a plain dose.
    ["Put 5 kg in the backpack for the step-ups.", "Step-ups 3 x 12. Week 4: add 5 kg to backpack"],
    ["Wear 5 kg in a backpack.", "Add 5 kg to backpack"],
    ["Use 10 lb at the ankle.", "Add 10 lb at ankle"],
    ["Do 15 minutes per session of cycling.", "Add 15 min per session of cycling"],
    ["Do 15 minutes of cycling per session.", "Add 15 min cycling per session"],
    ["Walk 400 m each day.", "Add 400 m walk each day"],
    ["Do 2 sessions per week.", "Add 2 sessions per week"],
    ["Do 3 sets of rows.", "Add 3 sets of rows per session"],
    ["Do calf raises with 20 kg per set.", "Calf raise 20 kg per set"],
    ["Use 5 kg per set.", "Lower trap raise 5 kg per set"],
    ["Squat 40 kg per set.", "Slow squats 40 kg per set"],
    // "Slow" and "climb" are a pace and an exercise here.
    ["Run at an easy pace for 20 minutes per session.", "Run slow 20 min per session"],
    ["Walk easily for 10 minutes per session.", "Warm-up: walk slow 10 min per session"],
    ["Use the stairs for 10 minutes per session.", "Cardio: stair climb 10 min per session"],
    ["Set the brace at 30° in week 2.", "Brace: increase 30° in week 2, 60° in week 4"],
    ["Ice it for 10 minutes.", "Pain is reduced by 10 minutes of ice"],
    ["Cycle for 10 minutes.", "Pain is reduced by 10 min cycling"],
    ["Be pain free in 6 weeks.", "Reduce pain by 6 weeks"],
    ["Do 3 sets.", "Increase the load, followed by 3 sets"],
    ["Lift 5 kg.", "Increase strength, as tested by 5 kg"],
    ["Hold for 30 seconds.", "Hold 30 s\nIncrease the load each week"],
    ["Use 5 kg per session.", "Increase\n5 kg per session"],
    // Where to put it.
    ["Raise the heel 2 cm.", "Raise the heel by 2 cm"],
    ["Use a box of 5 cm.", "Raise the box by 5 cm"],
    ["Let the hip sink 5 cm.", "Drop the hip by 5 cm"],
    // A threshold is the whole amount.
    ["The MCID is 2 points.", "Minimal clinically important difference: 2 points"],
    ["The MDC is 5°.", "Minimal detectable change of 5°"],
    ["A leg difference of 2 cm needs a lift.", "Leg length difference of 2 cm needs a lift"],
    // What can be read in two ways is for the model's check.
    ["The frontal plane angle is 5°.", "Frontal plane: +5°"],
    ["Pain was 3 points.", "Less pain in the test group (difference, 3 points; P < .01)"],
    ["Sprint 10 m.", "10 m faster than before"],
    ["Keep pain at 3/10 or less.", "Add 10 s every 2 weeks. Keep pain at 3/10 or less."],
    ["Jump from 30 cm.", "Drop of 30 cm"],
    ["60% of people had less pain.", "Reduction in pain in 60% of people"],
  ])("lets through %j from %j", (line, passage) => expect(loses(line, passage)).toBe(false))

  it("looks in every passage the line cites, and stays silent when none has the number", () => {
    const line = "Walk 500 m per session."
    expect(loses(line, "Increase 500 m per session.")).toBe(true)
    expect(loses(line, "Increase 500 m per session.", "Walk 500 m.")).toBe(false)
    expect(loses(line, "Increase 500 m per session.", "Increase by 500 m.")).toBe(true)
    expect(loses(line, "Walk.")).toBe(false)
  })

  it("reads the number as the other rule does", () => {
    expect(loses("Walk 1,000 m per session.", "Increase one thousand metres per session.")).toBe(true)
    // The writer's own count, not an amount.
    expect(loses("The slide names three tests.", "The pace fell by 3%.")).toBe(false)
  })

  it("does not count a change noun that is glued to a later amount", () => {
    const passage = "The slip increased by 4 mm, which may be a 5% to 30% reduction in space."
    expect(loses("The average 4 mm slip may mean a 5% to 30% reduction in space.", passage)).toBe(true)
    expect(loses("The slip grew 4 mm, a 5% to 30% reduction in space.", passage)).toBe(false)
    expect(loses("The 4 mm is a 5% to 30% reduction in space.", passage)).toBe(false)
  })

  it.each([
    "The 12% in the heavy group beat the 6% increase in the light group.",
    "Heavy loads made 12% against a 6% increase with light loads.",
  ])("lets the noun of a later amount in the same unit speak for both: %j", (line) =>
    expect(loses(line, "Strength increased by 12% in the heavy group and by 6% in the light group")).toBe(false),
  )

  it("does not see that any other change word belongs elsewhere: the model's check does", () => {
    expect(loses("Add load after you run 300 m per session.", "Increase 300 m per session.")).toBe(false)
    expect(loses("Lift 5 kg and cut the reps by 3.", "Add 5 kg per week. Cut the reps by 3.")).toBe(false)
  })

  it("is quick on a long, odd passage and on a long, odd line", () => {
    const started = performance.now()
    for (const part of ["(range, 5 kg ", "(5-5kg)", "5 ", "increase by 5 kg ", "about more than ", " ", "\n", "a"]) {
      const long = "increase by 4 kg " + part.repeat(100_000 / part.length) + " 5 kg"
      loses("Do 5 kg each week.", long)
      loses(long, "Increase by 5 kg.")
    }
    expect(performance.now() - started).toBeLessThan(2000)
  })
})
