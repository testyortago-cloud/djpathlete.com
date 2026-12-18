// functions/src/study/numbers-and-sides.ts — a plain rule before the model's check: a line with a number, or a side of
// the body, that is in none of its passages is never kept. It only says what is not there: a number that is there but
// belongs to something else, or two sides that changed places, is still for the model to see.

export const UNITS =
  "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(
    " ",
  )
export const TENS = "twenty thirty forty fifty sixty seventy eighty ninety".split(" ")
const ORDINALS = "first second third fourth fifth sixth seventh eighth ninth tenth".split(" ")
const HALVES: Record<string, number> = { "½": 0.5, "¼": 0.25, "¾": 0.75 }

const WORD = [...UNITS, ...TENS, "hundred", "thousand"].join("|")
const NUMBER_WORDS = new RegExp(String.raw`\b(?:${WORD})(?:(?:\s+and\s+|[\s-]+)(?:${WORD}))*\b`, "g")
/** Not the "seconds" of "30 seconds". */
const ORDINAL = new RegExp(String.raw`(?<!\d[\s-]*(?=second))\b(?:(${ORDINALS.join("|")})s?|quarters?)\b`, "g")

/** "one hundred and twenty" is 120; "two three" is 2 and 3. */
function valuesOf(words: string): number[] {
  const found: number[] = []
  let thousands = 0
  let rest: number | null = null
  let last = ""
  const end = () => {
    if (rest !== null) found.push(thousands + rest)
    thousands = 0
    rest = null
  }
  for (const word of words.split(/[\s-]+/)) {
    const big = last === "hundred" || last === "thousand"
    if (word === "and") {
      if (!big) end()
      continue
    }
    if (word === "thousand") {
      thousands = (rest ?? 1) * 1000
      rest = 0
    } else if (word === "hundred") rest = (rest || 1) * 100
    else {
      const unit = UNITS.indexOf(word)
      const value = unit >= 0 ? unit : (TENS.indexOf(word) + 2) * 10
      if (rest !== null && (big || (TENS.includes(last) && unit >= 1 && unit <= 9))) rest += value
      else {
        end()
        rest = value
      }
    }
    last = word
  }
  end()
  return found
}

/**
 * The text with every number in digits: "#2" was a word ("two", "twice"), "@2" a place in a row ("second"), and a
 * vertebra keeps its letter ("c5-6" is "c5-c6").
 */
function inDigits(text: string): string {
  return text
    .replace(/(\d*)\s?([½¼¾])/g, (_, whole: string, part: string) => ` ${Number(whole) + HALVES[part]} `)
    .normalize("NFKC")
    .replace(/\b([CTLS]) (?=\d{1,2}\b)/g, "$1")
    .toLowerCase()
    .replace(/(\d),(?=\d{3}(?!\d))/g, "$1")
    .replace(/\b(\d+(?:\.\d+)?)k\b/g, (_, n: string) => String(Number(n) * 1000))
    .replace(/\b([ctls])(\d{1,2})(\s*(?:[-–—]|to|through)\s*)(?=\d{1,2}\b)/g, "$1$2$3$1")
    .replace(NUMBER_WORDS, (words) =>
      valuesOf(words)
        .map((n) => `#${n}`)
        .join(" "),
    )
    .replace(/\b(once|twice|thrice)\b/g, (word) => `#${["once", "twice", "thrice"].indexOf(word) + 1}`)
    .replace(/(\d+) and a half\b/g, "$1.5")
    .replace(ORDINAL, (_, place?: string) => `@${place ? ORDINALS.indexOf(place) + 1 : 4}`)
}

/** A vertebra ("c5") and a plain number are never the same. */
const TOKEN = /(?<![a-z\d])([ctls])(\d{1,2})(?![a-z\d]|\.\d)|([#@]?)(\d+(?:\.\d+)?|(?<!\w)\.\d+)/g

/** Right after a number: what makes even a small one a dose. */
const DOSE =
  /^\s*(?:(?:to|or|[-–—])\s*#?\d+(?:\.\d+)?)?[\s-]*(?:(?:slow|full|more|hard|easy|working)\s+)?(?:sets?|reps?|repetitions?|rounds?|times|sessions?|sec(?:ond)?s?|min(?:ute)?s?|hours?|days?|weeks?|months?|years?|percent|degrees?|(?:kilo|centi|milli)?met(?:re|er)s?|kilo(?:gram)?s?|pounds?|inch(?:es)?|(?:a|per|each|every)\s+(?:day|week|month|session)|daily|weekly)\b/

const numbersIn = (text: string) => {
  const plain = inDigits(text)
  return [...plain.matchAll(TOKEN)].map((m) => ({
    key: m[1] ? m[1] + Number(m[2]) : String(Number(m[4])),
    value: Number(m[2] ?? m[4]),
    /** "#" for a word, "@" for a place in a row, "" for digits. */
    as: m[3] ?? "",
    dose: DOSE.test(plain.slice(m.index + m[0].length)),
  }))
}

/**
 * Digits must always be in a passage. A small number in words may be the writer's own count of what a passage lists
 * ("four questions"), so it must be there only when it is a dose; "one" and "first" are ordinary words.
 */
const mustBeThere = ({ as, value, dose }: ReturnType<typeof numbersIn>[number]) =>
  as === "" || (as === "#" && value !== 1 && (value > 10 || dose))

const BODY = String.raw`(?:(?:gh|glenohumeral|ac|sc|si|sacroiliac|hip|knee|elbow|ankle|shoulder)\s+joint|side|shoulder|scapula|humerus|clavicle|arm|forearm|elbow|wrist|hand|finger|thumb|rib|lung|chest|neck|hemidiaphragm|diaphragm|pelvis|hip|groin|glute|gluteus|buttock|thigh|quad|quadriceps|hamstring|adductor|abductor|knee|patella|shin|leg|calf|achilles|ankle|foot|heel|toe|limb|biceps|triceps|deltoid|lat|pec|trap|oblique|psoas|sij?|ear|eye)(?:s|es)?`
const BETWEEN =
  "(?:(?:upper|lower|inner|outer|medial|lateral|anterior|posterior|front|rear|back|lead|trail|dominant|throwing|long head of(?: the)?)[\\s-]+)?"
/** After "the right hip ...", these mean that "right" may be "correct". */
const CHOICE =
  "(?:exercise|stretch|drill|test|position|angle|height|width|alignment|mechanics|load|diagnosis|progression)"

/** Left or right, only where it can be nothing but a side. Anything less clear is left to the model. */
const CLEAR = (side: string) => [
  new RegExp(String.raw`\b${side}[\s-]+(?:sided|handed|footed)\b`, "i"),
  new RegExp(
    String.raw`${side === "right" ? String.raw`(?<!\bthe\s+(?=right[\s-]+${BETWEEN}${BODY}\s+${CHOICE}))` : ""}\b${side}[\s-]+${BETWEEN}${BODY}\b`,
    "i",
  ),
  new RegExp(
    String.raw`\bleft\s*(?:\/|and|or|vs\.?|versus|to)\s*right\b|\bright\s*(?:\/|and|or|vs\.?|versus|to)\s*left\b`,
    "i",
  ),
  new RegExp(String.raw`\b(?:to|on|towards?|from)\s+(?:the|his|her|your|their)\s+${side}(?=\s*(?:[.,;:)]|$))`, "i"),
]

/**
 * Where something stands in a picture ("a logo in the bottom right corner"). A slide's passage often describes its
 * pictures, and this is no side of the body.
 */
const IN_A_PICTURE = new RegExp(
  [
    String.raw`\b(?:top|bottom|upper|lower|middle|far|viewer['’]s)[\s-]+(?:left|right)\b(?![\s-]+(?!side)${BETWEEN}${BODY}\b)`,
    String.raw`\b(?:left|right)(?:[\s-](?:hand|side))?[\s-]+(?:corner|edge|panel|column|half|portion|image|photo|photograph|picture|illustration|drawing)\b`,
    String.raw`\b(?:left|right)[\s-]+side\s+of\s+the\s+(?:image|photo|picture|slide|frame|screen|drawing)\b`,
    String.raw`\bon\s+the\s+(?:left|right)(?:\s+side)?(?=,|\s+(?:is|are|an?|the|there)\b)`,
    String.raw`\bfrom\s+left\s+to\s+right\b`,
  ].join("|"),
  "gi",
)

/** How a line says each side, and every way a passage may say it. */
const SIDES: { line: RegExp[]; passage: RegExp }[] = [
  { line: CLEAR("left"), passage: /\b(?:left|LEFT|Left)\b|(?<!\d\s?)\bL\b/ },
  { line: CLEAR("right"), passage: /\b(?:right|RIGHT|Right)\b|\bR\b/ },
  { line: [/\bbilateral/i], passage: new RegExp(String.raw`\bbilateral|\bboth\s+(?:\w+\s+)?${BODY}\b`, "i") },
  { line: [/\bunilateral/i], passage: new RegExp(String.raw`\bunilateral|\b(?:single|one|1)[\s-]+${BODY}\b`, "i") },
  { line: [/\bipsilateral/i], passage: /\bipsilateral|\bsame[\s-]+side/i },
  {
    line: [/\bcontralateral/i],
    passage: new RegExp(String.raw`\bcontralateral|\b(?:opposite|other)[\s-]+${BODY}\b`, "i"),
  },
]

/** Whether the line has a number, or a side of the body, that none of its passages has. */
export function saysNewNumberOrSide(line: string, passages: string[]): boolean {
  const wanted = numbersIn(line).filter(mustBeThere)
  if (wanted.length) {
    const there = new Set(passages.flatMap((p) => numbersIn(p).map((n) => n.key)))
    if (wanted.some((n) => !there.has(n.key))) return true
  }
  const sides = SIDES.filter((side) => side.line.some((r) => r.test(line)))
  if (!sides.length) return false
  const said = passages.map((p) => p.replace(IN_A_PICTURE, " "))
  return sides.some((side) => !said.some((p) => side.passage.test(p)))
}
