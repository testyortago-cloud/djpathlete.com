import { describe, it, expect } from "vitest"
import { STUDY_BODY_AREAS, type BodyArea, type StudyBodyArea } from "@/lib/study/body-areas"
import { gapAreas as gapAreasOf } from "@/lib/study/gap-areas"

const gapAreas = (question: string, own: BodyArea[] = []) => gapAreasOf(question, [...STUDY_BODY_AREAS, ...own])

const GENERAL = [null]

describe("questions that were really asked, and plain ones like them", () => {
  it.each<[string, (StudyBodyArea | null)[]]>([
    ["Is thoracic outlet syndrome more common on the left or the right side?", ["neck"]],
    ["What pressure should my car tyres be?", GENERAL],
    ["How long does carpal tunnel surgery take to heal?", ["elbow"]],
    ["When can someone sprint again after a hamstring strain?", ["hamstring"]],
    ["How heavy should the kettlebell be when a golfer does bottoms-up carries?", GENERAL],
    ["How much stronger does the rotator cuff get after six weeks of training?", ["shoulder"]],
    ["How long should a runner rest with a stress fracture in the shin?", ["ankle"]],
    ["What is the best treatment for tennis elbow?", ["elbow"]],
    ["How many sets and reps of serratus wall slides should I give?", ["shoulder"]],
    ["When should I send a neck client to someone else?", ["neck"]],
    ["How many pitches can a teenage pitcher throw in a week?", GENERAL],
    ["My client's back hurts when he deadlifts, what should I change?", ["back"]],
    ["Why does my back hurt after deadlifts?", ["back"]],
    ["How do I train someone with a sore back?", ["back"]],
    ["What exercises help a stiff back?", ["back"]],
    ["What should I do when his back is tight?", ["back"]],
    ["Is deadlifting safe for people with back problems?", ["back"]],
    ["How do I train with an injured back?", ["back"]],
    ["Can an injured back tolerate deadlifts?", ["back"]],
    ["How much load can a sore back tolerate?", ["back"]],
    ["How much load can the lower back tolerate?", ["back"]],
    ["Should I send someone with a bad back to a doctor?", ["back"]],
    ["How do I get a client with a stiff back to squat?", ["back"]],
    ["What should I change when his upper back hurts?", ["neck"]],
    ["When can she get back on her feet after ACL surgery?", ["knee"]],
    ["What causes pain in feet?", ["ankle"]],
  ])("%s", (question, areas) => {
    expect(gapAreas(question)).toEqual(areas)
  })
})

describe("every ordinary name of an area", () => {
  it.each<[StudyBodyArea, string]>([
    ["knee", "knee, knees, kneecap, patella, patellar, patellofemoral, ACL, PCL, MCL, meniscus, meniscal"],
    ["ankle", "ankle, foot, feet, heel, toe, toes, Achilles, plantar, shin, shins, calf, calves"],
    ["hamstring", "hamstring, hamstrings, thigh, quad, quads, quadriceps, biceps femoris"],
    ["hip", "hip, hips, groin, glute, glutes, adductor, adductors, piriformis, femoral neck, neck of the femur"],
    [
      "back",
      "low back, lower back, low-back, back pain, back spasms, bad back, tight back, injured back, lumbar, sciatica, disc, slipped disc, SI joint",
    ],
    [
      "shoulder",
      "shoulder, rotator cuff, scapula, scapular, serratus, supraspinatus, infraspinatus, subscapularis, teres minor, cuff tear, AC joint",
    ],
    [
      "elbow",
      "elbow, golfer's elbow, wrist, hand, hands, finger, thumb, forearm, carpal tunnel, cubital tunnel, Tommy John, UCL",
    ],
    [
      "neck",
      "neck, cervical, upper back, upper-back, thoracic, whiplash, trap, traps, trapezius, levator scapulae, cervical disc, disc in the neck",
    ],
  ])("%s", (area, words) => {
    for (const word of words.split(", ")) {
      expect([word, gapAreas(`What helps the ${word} most?`)]).toEqual([word, [area]])
    }
  })

  it("whatever its capitals, its spaces and the marks around it", () => {
    expect(gapAreas("KNEE?")).toEqual(["knee"])
    expect(gapAreas("Does acl (the ligament) heal?")).toEqual(["knee"])
    expect(gapAreas("Is lower\n  back pain normal?")).toEqual(["back"])
    expect(gapAreas("What is knee-over-toe training?")).toEqual(["knee", "ankle"])
  })
})

it("a question can be in two areas, in the order of the areas", () => {
  expect(gapAreas("Does a stiff hip cause knee pain?")).toEqual(["knee", "hip"])
  expect(gapAreas("Can lower back pain come from a stiff upper back?")).toEqual(["back", "neck"])
})

describe("words that mean something else", () => {
  it.each([
    "When can she go back to running?",
    "When can he come back after surgery?",
    "When can she go back pain-free?",
    "When can she go back problem-free?",
    "How do I get someone who was injured back to running?",
    "How do I ease an athlete who is injured back into lifting?",
    "How do I get an athlete back injury free?",
    "How should the bar lower back to the floor?",
    "How do I lower back into the squat?",
    "Is rest better? On the other hand, does it slow healing?",
    "On one hand rest helps, but is loading better?",
    "Is hands-on treatment better than exercise?",
    "How many hands on sessions should I book?",
    "When should I hand a client over to a doctor?",
    "When should I hand him over to a physio?",
    "When do I hand them over to a doctor?",
    "When should I hand her to someone else?",
    "When do I hand someone over to a doctor?",
    "When do I hand an injured athlete over to a doctor?",
    "How do I train hand-eye coordination?",
    "Should I use a hand-held dynamometer?",
    "Is there a rule of thumb for adding weight?",
    "How heavy should a trap-bar deadlift be?",
    "How wide is a shoulder-width stance?",
    "Can he jump a 10 foot gap?",
    "How far is 20 feet in a sprint?",
    "Is a 2 foot box jump too high?",
    "How many feet of sprinting per session?",
    "How many square feet does a home gym need?",
    "Why can't my client touch his toes?",
    "How many toes-to-bar should I program?",
    "How tight should a BFR cuff be?",
    "Is half-kneeling better than standing?",
    "How many handstands should a beginner do?",
    "How hard is a quadruped crawl?",
    "What is the best exercise for a torn labrum?",
    "Is impingement a real thing?",
    "How do I train the abdomen after a baby?",
    "",
  ])("%s", (question) => {
    expect(gapAreas(question)).toEqual(GENERAL)
  })

  it("do not hide one that does name an area", () => {
    expect(gapAreas("On the other hand, is the wrist safe?")).toEqual(["elbow"])
    expect(gapAreas("Where do the hands go: hands on hips?")).toEqual(["hip", "elbow"])
    expect(gapAreas("Does upper back pain need a scan?")).toEqual(["neck"])
    expect(gapAreas("When can she go back to running after knee surgery?")).toEqual(["knee"])
  })
})

describe("an area of his own has only its name to go by", () => {
  const own = (label: string): BodyArea => ({ code: "own-0a1b2c3d", label })
  it.each([
    ["Calf and shin", "What helps a tight calf?", true],
    ["Calf and shin", "Is it a shin splint?", true],
    ["Calf and shin", "What about calf-raises?", true],
    ["Rib cage", "How do I move the rib cage?", true],
    ["Rib cage", "Is it a broken rib?", false],
    ["Ribs", "Is it a broken rib?", true],
    ["Rib cage", "How big is the cage?", false],
    ["Runner's toe", "What is runner's toe?", true],
    ["Core (front)", "Is the core (front) weak?", false], // a bracket is no end of a word; it must only not break
    ["Jaw", "Does jawing help?", false],
    ["& /", "Is anything about this?", false],
    ["S", "Is anything about this?", false],
  ])("%s: %s %s", (label, question, about) => {
    expect(gapAreas(question, [own(label)]).includes("own-0a1b2c3d")).toBe(about)
  })

  it("comes after the eight, and is beside them", () => {
    expect(gapAreas("What helps a tight calf?", [own("Calf and shin")])).toEqual(["ankle", "own-0a1b2c3d"])
  })
})
