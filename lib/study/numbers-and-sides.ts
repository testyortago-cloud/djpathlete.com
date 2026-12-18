// GENERATED from functions/src/study/numbers-and-sides.ts by scripts/gen-study-twins.mjs: do not edit, change the original.
// functions/src/study/numbers-and-sides.ts — a plain rule before the model's check: a line with a number, or a side of
// the body, that is in none of its passages is never kept. It only says what is not there: a number that is there but
// belongs to something else, or two sides that changed places, is still for the model to see.

export const UNITS =
  "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(
    " ",
  )
export const TENS = "twenty thirty forty fifty sixty seventy eighty ninety".split(" ")
const ORDINALS = "first second third fourth fifth sixth seventh eighth ninth tenth eleventh twelfth".split(" ")
const HALVES: Record<string, number> = { "½": 0.5, "¼": 0.25, "¾": 0.75 }

const WORD = [...UNITS, ...TENS, "hundred", "thousand"].join("|")
const NUMBER_WORDS = new RegExp(String.raw`\b(?:${WORD})(?:(?:\s+and\s+|[\s-]+)(?:${WORD}))*\b`, "g")
/** A place in a row, never the unit: not "seconds", nor the "second" of "30 second", "per second" or "a second". */
const ORDINAL = new RegExp(
  String.raw`(?<!(?:\d|\/|\b(?:per|an?|each|every))[\s-]*(?=second))\b(?:(${ORDINALS.join("|")})(?<!second(?=s))s?|quarters?)\b`,
  "g",
)
/** "Grades I-": what makes the I, IV or V after it a number. */
const NUMBERED = /\b(?:phase|gr(?:ade)?|type|stage|level|tier|step)s?\s+(?:[IV\d]+\s*(?:[-–—/,&]|and|or|to)\s*)*$/i
const ROMAN = ["I", "II", "III", "IV", "V"]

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
 * The text with every number in digits: "#2" was a word ("two", "twice"), "@2" a place in a row ("second"), "^2" that
 * place in digits ("2nd"), "~2" is below zero, and a vertebra keeps its letter ("c5/6" is "c5/c6").
 */
function inDigits(text: string): string {
  return text
    .replace(/[#@~^]|\b(?:https?:\/\/|www\.)\S+/g, " ")
    .replace(/(?<=\d)[⁰¹²³⁴-⁹]+/g, " ") // a footnote mark
    .replace(/(\d*)\s?([½¼¾])/g, (_, whole: string, part: string) => ` ${Number(whole) + HALVES[part]} `)
    .normalize("NFKC")
    .replace(/\b([CTLS]) (?=\d{1,2}\b)/g, "$1")
    .replace(/\b(?:I{1,3}|IV|V)\b/g, (n, at: number, all: string) =>
      n.startsWith("II") || NUMBERED.test(all.slice(0, at)) ? String(ROMAN.indexOf(n) + 1) : n,
    )
    .toLowerCase()
    .replace(/(\d),(?=\d{3}(?!\d))/g, "$1")
    .replace(/\b(\d+(?:\.\d+)?)k\b/g, (_, n: string) => String(Number(n) * 1000))
    .replace(/\b([ctls])(\d{1,2})(\s*(?:[-–—/]|to|through)\s*)(?=\d{1,2}\b)/g, "$1$2$3$1")
    .replace(/(?<![a-z])x(?=\d)/g, "x ")
    .replace(/(\d)(?:st|nd|rd|th)\b/g, "$1^")
    .replace(NUMBER_WORDS, (words) =>
      valuesOf(words)
        .map((n) => `#${n}`)
        .join(" "),
    )
    .replace(/\b(once|twice|thrice)\b/g, (word) => `#${["once", "twice", "thrice"].indexOf(word) + 1}`)
    .replace(/(\d+) and a half\b/g, "$1.5")
    .replace(ORDINAL, (_, place?: string) => `@${place ? ORDINALS.indexOf(place) + 1 : 4}`)
    .replace(/(?<=^|[\s(])(?<![\d°%]\s*)(?:[-–−]|(?<!\bor )minus )(?=[\d#.])/g, "~")
}

const TOKEN = /([a-z]+)(\d+(?:\.\d+)?)|(~?)([#@]?)(\d+(?:\.\d+)?|(?<!\w)\.\d+)(\^?)/g

/** Right after a number: what makes even a small one a dose. */
const DOSE =
  /^\s*(?:(?:to|or|[-–—])\s*#?\d+(?:\.\d+)?)?[\s-]*(?:or more\s+)?(?:(?:(?:slow|full|more|hard|easy|heavy|light|working)\s+)?(?:sets?|reps?|repetitions?|rounds?|times|sessions?|sec(?:ond)?s?|min(?:ute)?s?|hours?|days?|weeks?|months?|years?|percent|degrees?|(?:kilo|centi|milli)?met(?:re|er)s?|kilo(?:gram)?s?|[kcm]?m|kgs?|lbs?|breaths?|pounds?|inch(?:es)?|(?:a|per|each|every)\s+(?:day|week|month|session|side|arm|leg)|daily|weekly|miles?|[gsx])\b|[%°×])/

/** "1-2 min" and "60 to 120 seconds" are the same: the unit counts for both ends. */
const TIME = /^(?:\s*(?:to|or|[-–—])\s*#?\d+(?:\.\d+)?)?[\s-]*(?:(min(?:ute)?s?)|s(?:ec(?:ond)?s?)?)\b/

/** Only degrees can be below zero; before anything else a dash is a dash. */
const DEGREES = /^[^a-z]*(?:to [^a-z]*)?(?:°|deg)/

/** Where the number belongs to the letters before it, so that it is no plain number: a vertebra, "co2", "vo2". */
const NAME = /^(?:[ctlsho]|co|vo)$/
/** In a line only these need their letter: a "VO 2 max" in a passage is the line's "VO2 max". */
const VERTEBRA = /^[ctls]$/

const numbersIn = (text: string) => {
  const plain = inDigits(text)
  return [...plain.matchAll(TOKEN)].map((m) => {
    const [all, word, end, below, mark, digits, place] = m
    const value = Number(end ?? digits)
    const after = plain.slice(m.index + all.length)
    const dose = DOSE.test(after)
    const time = mark !== "@" && TIME.exec(after)
    const keys = time ? [`${time[1] ? value * 60 : value} s`] : []
    if (word) keys.push(word + value)
    if (place || mark === "@") keys.push(`@${value}`)
    if (mark !== "@" && !NAME.test(word)) keys.push(`${value}`)
    return {
      /** In a line: one of these must be in a passage. "Phase 2" may be "the second phase", "2 sets" may not. */
      needs:
        below && DEGREES.test(after)
          ? [`-${value}`]
          : word
            ? [...keys, ...(VERTEBRA.test(word) ? [] : [`${value}`])]
            : dose
              ? keys
              : [...keys, `@${value}`],
      /** In a passage: what it backs. "-3 sets" may be a list's dash. */
      backs: below ? [`-${value}`, ...keys] : keys,
      value,
      /** "#" for a word, "@" for a place in words, "" for digits. */
      mark,
      dose,
    }
  })
}

/**
 * Digits must always be in a passage. A small number in words may be the writer's own count of what a passage lists
 * ("four questions"), so it must be there only when it is a dose; "one" and "first" are ordinary words.
 */
const mustBeThere = ({ mark, value, dose }: ReturnType<typeof numbersIn>[number]) =>
  !mark || (mark === "#" && value !== 1 && (value > 10 || dose))

const BODY = String.raw`(?:(?:gh|glenohumeral|ac|sc|si|sacroiliac|hip|knee|elbow|ankle|shoulder)\s+joint|side|shoulder|scapula|humerus|clavicle|arm|forearm|elbow|wrist|hand|finger|thumb|rib|lung|chest|neck|hemidiaphragm|diaphragm|pelvis|hip|groin|glute(?:us(?:\s+m\w+us)?)?|buttock|thigh|quad|quadriceps|hamstring|adductor|abductor|knee|patella|shin|leg|calf|achilles|ankle|foot|heel|toe|limb|biceps|triceps|deltoid|lat|pec|trap|oblique|psoas|sij?|ear|eye)(?:s|es)?`
const BETWEEN =
  "(?:(?:upper|lower|inner|outer|medial|lateral|anterior|posterior|front|rear|back|lead|trail|dominant|throwing|long head of(?: the)?)[\\s-]+)?"
/** What comes after a whole "the right hip": the end, or a word that cannot belong to it. */
const ENDS = String.raw`(?=\s*(?:[.,;:!?)]|$)|\s+(?:is|are|was|has|does|can|may|must|should|will|on|in|at|to\s+the|of|with|while|as|when|until|then|by|from|over)\b)`

/**
 * Left or right, only where it can be nothing but a side. Anything less clear is left to the model: in "the right hand
 * placement" and "the right hip and knee angles", "right" may be "correct".
 */
const CLEAR = (side: string) => [
  new RegExp(String.raw`\b${side}[\s-]+(?:sided|handed|footed)\b`, "i"),
  new RegExp(String.raw`${side === "right" ? String.raw`(?<!\bthe\s+)` : ""}\b${side}[\s-]+${BETWEEN}${BODY}\b`, "i"),
  new RegExp(String.raw`\bthe\s+${side}[\s-]+${BETWEEN}${BODY}(?:\s+side)?${ENDS}`, "i"),
  new RegExp(String.raw`\b(?:to|on|towards?|from)\s+(?:the|his|her|your|their)\s+${side}(?=\s*(?:[.,;:)]|$))`, "i"),
]

/**
 * Where something stands in a picture ("a logo in the bottom right corner"). A slide's passage often describes its
 * pictures, and this is no side of the body.
 */
const IN_A_PICTURE = new RegExp(
  [
    String.raw`\b(?:top|bottom)[\s-]+(?:left|right)\s+and\b`,
    String.raw`\b(?:top|bottom|upper|lower|middle|far)[\s-]+(?:left|right)${ENDS}`,
    String.raw`\bviewer['’]s\s+(?:left|right)\b`,
    String.raw`\b(?:left|right)(?:[\s-](?:hand|side))?[\s-]+(?:corner|edge|panel|column|image|photo|photograph|picture|illustration|drawing)\b`,
    String.raw`\b(?:left|right)[\s-]+side\s+of\s+the\s+(?:image|photo|picture|slide|frame|screen|drawing)\b`,
    String.raw`\bon\s+the\s+(?:left|right)(?:\s+side)?(?=,|\s+(?:is|are|an?|the|there)\b)(?!(?:\W+\w+){0,3}\W+${BODY}\b)`,
    String.raw`\bfrom\s+left\s+to\s+right(?=\s*[:,])`,
  ].join("|"),
  "gi",
)

const LEFT = String.raw`(?:\b(?:left|Left|LEFT|L[tT])\b|(?<!\d\s?)\bL\b)`
const RIGHT = String.raw`\b(?:right|Right|RIGHT|R[tT]?)\b`
const BOTH = String.raw`\bbilateral|\b(?:both|double|two|2)[\s-]+(?:\w+\s+)?${BODY}\b`

/** How a line says each side, and every way its passages may say it. */
const SIDES: { line: RegExp[]; passage: RegExp[] }[] = [
  { line: CLEAR("left"), passage: [new RegExp(LEFT)] },
  { line: CLEAR("right"), passage: [new RegExp(RIGHT)] },
  {
    line: [/\b(?:left\s*(?:\/|and|or|vs\.?|versus|to)\s*right|right\s*(?:\/|and|or|vs\.?|versus|to)\s*left)\b/i],
    passage: [new RegExp(`${LEFT}[^]*${RIGHT}|${RIGHT}[^]*${LEFT}`), new RegExp(BOTH, "i")],
  },
  { line: [/\bbilateral/i], passage: [new RegExp(BOTH, "i")] },
  { line: [/\bunilateral/i], passage: [new RegExp(String.raw`\bunilateral|\b(?:single|one|1)[\s-]+${BODY}\b`, "i")] },
  { line: [/\bipsilateral/i], passage: [new RegExp(String.raw`\bipsilateral|\bsame[\s-]+${BODY}\b`, "i")] },
  {
    line: [/\bcontralateral/i],
    passage: [new RegExp(String.raw`\bcontralateral|\b(?:opposite|other)[\s-]+${BODY}\b`, "i")],
  },
]

/** Whether the line has a number, or a side of the body, that none of its passages has. */
export function saysNewNumberOrSide(line: string, passages: string[]): boolean {
  const wanted = numbersIn(line).filter(mustBeThere)
  if (wanted.length) {
    const there = new Set(passages.flatMap((p) => numbersIn(p).flatMap((n) => n.backs)))
    if (wanted.some((n) => !n.needs.some((key) => there.has(key)))) return true
  }
  const sides = SIDES.filter((side) => side.line.some((r) => r.test(line)))
  if (!sides.length) return false
  const said = passages.map((p) => p.replace(IN_A_PICTURE, " ")).join("\n")
  return sides.some((side) => !side.passage.some((r) => r.test(said)))
}
