// lib/study/gap-areas.ts — which body areas a question is about that no course covers, from its words. A gap has no area
// in the database: it is only recorded when all the courses were asked.
// ponytail: a list of words, so a subject without one of them ("How many pitches can a pitcher throw?") is General, and
// a body part in a saying that OTHER_MEANINGS does not have ("foot the bill") gives its area. When that is not good
// enough, have Haiku tag the question when it is recorded, and keep that in a column.
import {
  STUDY_BODY_AREA_CODES,
  isOwnArea,
  type BodyArea,
  type FixedBodyArea,
  type StudyBodyArea,
} from "@/lib/study/body-areas"

/**
 * Whole words, with a | between them. Capitals do not count, a hyphen is a space, and an "s" may follow. A name of two
 * areas alike (labrum, impingement) is in neither. (?!...) and (?<!...) are what may not come after or before it.
 */
const WORDS: Record<FixedBodyArea, string[]> = {
  knee: ["knee|kneecap|patella|patellar|patellofemoral|meniscus|menisci|meniscal|ACL|PCL|MCL|LCL|cruciate"],
  ankle: [
    "ankle|foot|feet|forefoot|midfoot|barefoot|heel|toe|achilles|plantar",
    "shin|calf|calves|soleus|gastrocnemius|lower leg|deltoid ligament",
  ],
  hamstring: ["hamstring|thigh|quad|quadricep|rectus femoris|biceps femoris"],
  hip: [
    "hip|groin|glute|gluteal|gluteus|adductor|abductor|piriformis|psoas|iliopsoas",
    "femoral neck|neck of (?:the )?femur",
  ],
  back: [
    "low back|lower back(?! (?:down|to|onto|into)\\b)",
    "(?:bad|sore|stiff|tight) back|injured back(?! (?:to|into)\\b)",
    "(?<!(?:upper|mid|middle) )back (?:pain|ache|spasm|injury|injuries|surgery|strain|stiffness)(?! free)",
    "(?<!(?:upper|mid|middle) )back (?:hurt|problem(?! free)|is (?:sore|stiff|tight))",
    "lumbar|sciatica|sciatic|sacroiliac|SI joint",
    "(?<!(?:cervical|neck|thoracic) )dis[ck](?! in (?:the|his|her) neck)",
  ],
  shoulder: [
    "shoulder|rotator cuff|cuff (?:muscle|tear|repair|tendon)",
    "supraspinatus|infraspinatus|subscapularis|teres minor",
    "scapula|(?<!levator )scapulae|scapular|serratus|deltoid(?! ligament)|collarbone|clavicle|AC joint",
  ],
  elbow: ["elbow|forearm|wrist|hand|finger|thumb|carpal tunnel|cubital tunnel|tommy john|UCL|ulnar"],
  neck: [
    "(?<!femoral )neck(?! of (?:the )?femur)|cervical|whiplash",
    "upper back|mid back|middle back|thoracic|trap(?! bar)|trapezius|levator|rhomboid",
  ],
}

/** Taken out first: there is the name of a body part in them, and they are not about one. */
const OTHER_MEANINGS = [
  "on (?:the )?(?:one|other) hand|hands on|hands off|hands free|hand held|hand eye|by hand|(?:first|second) hand",
  "(?:left|right) hand side|hand (?:over|off|out|him|her|them|someone)",
  "hand (?:a|an|the|my) (?:\\w+ )?(?:client|athlete|patient|player)",
  "rules? of thumb|head to toe|toe touch(?:es)?|touch(?:ing)? (?:the|your|their|his|her|my) toes|toes to bar",
  "(?:shoulder|hip|knee) (?:width|height)|back on (?:his|her|their|my) feet",
  "(?:[3-9]|\\d\\d+) (?:foot|feet)|[12] (?:foot|feet) (?:box|high|jump)|(?:how many|square) feet",
]

const wordsIn = (list: string[], flags: string) => new RegExp(`\\b(?:${list.join("|")})s?\\b`, flags)
const OTHERS = wordsIn(OTHER_MEANINGS, "gi")
const FIXED = STUDY_BODY_AREA_CODES.map((code) => ({ code, names: wordsIn(WORDS[code], "i") }))

const oneSpace = (text: string) => text.replace(/[\s\u2010-\u2015-]+/g, " ").trim()

/**
 * An own area has no list of words, only the name he gave it: "Calf and shin" is calf or shin, "Rib cage" is only the two
 * together. A last "s" is left off, because one may follow.
 */
function namesOf({ code, label }: BodyArea) {
  const names = oneSpace(label)
    .split(/ ?(?:[,/&+]| and | or ) ?/i)
    .map((name) => name.replace(/s$/i, "").replace(/[^\p{L}\p{N} ]/gu, "\\$&"))
    .filter(Boolean)
  // An empty list would be in every question.
  return { code, names: names.length ? wordsIn(names, "i") : /(?!)/ }
}

/** In the order of `areas`, which are all that the business has. Never empty: `[null]` is General. */
export function gapAreas(question: string, areas: readonly BodyArea[]): (StudyBodyArea | null)[] {
  const words = oneSpace(question).replace(OTHERS, "…")
  const about = [...FIXED, ...areas.filter((a) => isOwnArea(a.code)).map(namesOf)]
    .filter(({ names }) => names.test(words))
    .map(({ code }) => code)
  return about.length ? about : [null]
}
