// GENERATED from functions/src/study/numbers-and-sides.ts by scripts/gen-study-twins.mjs: do not edit, change the original.
// functions/src/study/numbers-and-sides.ts — a plain rule before the model's check: a line with a number, or a side of
// the body, that is in none of its passages is never kept. It only says what is not there: a number that is there but
// belongs to something else, or two sides that changed places, is still for the model to see.
// And a second one (losesTheChange): an amount that its passages give only as a change is not the whole amount.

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
      /** The text on both sides of it, for losesTheChange. */
      before: plain.slice(0, m.index),
      after,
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

// ---- A change stays a change ----

const N = String.raw`[#~]?\d+(?:\.\d+)?`
const SHARE = String.raw`(?:%|°|×|(?:x|fold|times|per ?cent|percentage points?|deg(?:rees?)?)\b(?!\s*\d))`
const DAYS = String.raw`(?:days?|weeks?|wks?|months?|years?|yrs?)\b`
const MINUTES = String.raw`(?:hours?|hrs?|min(?:ute)?s?|s(?:ec(?:ond)?s?)?|ms)\b`
const SETS = String.raw`(?:sets?|reps?|repetitions?)\b(?!\s+of\b)`
const LENGTH = String.raw`(?:[kcm]?m|(?:kilo|centi|milli)?met(?:re|er)s?|inch(?:es)?|feet|ft|miles?|steps?)\b`
const LOAD = String.raw`(?:kgs?|kilo(?:gram)?s?|lbs?|pounds?)\b`
/** What is counted. "Add 2 sessions per week" may be all there is to do, so these need more to be a change. */
const COUNT = String.raw`(?:sessions?|visits?|workouts?|(?:foot\s+)?contacts?|jumps?|hops?|throws?|balls?|pitch(?:es)?|swings?)\b`
const OTHER = String.raw`(?:points?|pts?|g|nm|newtons?|n|w(?:atts?)?|bpm|mmhg)\b`
const UNIT = `(?:${[SHARE, DAYS, MINUTES, SETS, LENGTH, LOAD, COUNT, OTHER].join("|")})`
const OWN_UNIT = new RegExp(
  String.raw`^[\s-]*(?:(?<share>${SHARE})|(?<days>${DAYS})|(?<minutes>${MINUTES})|(?<sets>${SETS})|(?<length>${LENGTH})|(?<load>${LOAD})|(?<count>${COUNT})|(?<other>${OTHER}))`,
)
/** What stands before or after a range counts for both its ends. */
const RANGE_BEFORE = new RegExp(String.raw`${N}[\s-]*(${UNIT})?\s*([-–—]|\bto\b|\bor\b)\s*$`)
const RANGE_AFTER = new RegExp(String.raw`^[\s-]*(${UNIT})?\s*([-–—]|\bto\b|\bor\b)\s*${N}`)

/** The end of a sentence or of a point in a list. An empty line is one too: see `apart`. */
const BREAK = /[.;!?](?=\s|$)|\n\s*(?:\n|[•●▪◦–-]\s)/
/** A slide's points often have no mark, but start with a capital. For reading the numbers this changes nothing. */
const apart = (text: string) => text.replace(/\n(?=\s*[A-Z•●▪◦])/g, "\n\n")

/** "by about 5", "by an average of 5", "no more than 5". */
const ABOUT = String.raw`(?:(?:(?:no\s+|not\s+)?(?:more|less|greater)\s+than|at\s+(?:least|most)|up\s+to|as\s+much\s+as|about|approximately|around|roughly|nearly|almost|only|just|on\s+average|an?\s+(?:further|extra|additional|average|mean|median|total)(?:\s+of)?|max(?:imum)?(?:\s+of)?)\s+|[≤≥<>]\s*)*`
const ROSE = String.raw`(?:(?:increas|decreas|reduc|improv|declin)(?:e[sd]?|ing)|(?:(?:re)?gain|shorten|lengthen)(?:s|ed|ing)?|los(?:es?|t|ing))`
const MOVED = String.raw`(?:ris(?:es?|en|ing)|rose|fall(?:s|en|ing)?|fell|drop(?:s|ped|ping)?|grow(?:s|n|ing)?|grew|rais(?:e[sd]?|ing)|cut(?:s|ting)?|shr[iau]nk(?:s|ing)?|chang(?:e[sd]?|ing)|var(?:y|ies|ied)|trim(?:s|med|ming)?|(?:lower|narrow|widen|climb|extend|delay|prolong|worsen|slow|deepen|boost|bump|ramp)(?:s|ed|ing)?|(?:progress|exceed|differ)(?:e?s|ed|ing)?)`
const LONGER =
  "(?:longer|shorter|higher|lower|greater|larger|smaller|bigger|heavier|lighter|faster|slower|deeper|wider|narrower|further|farther|older|younger|stronger|weaker|better|worse)"
const MORE = `(?:more|less|fewer|extra|additional|${LONGER})`
const CHANGE = "(?:increase|decrease|reduction|improvement|gain|loss|decline|difference|deficit|change|increment)"
/** "Lower back" and "lower trap" are places. */
const PLACE = String.raw`(?:body|back|limbs?|legs?|extremit\w+|trap\w*|cervical|thoracic|lumbar|half|quarter|third|arms?|ab(?:s|domen|dominals?)|ribs?|fib(?:er|re)s?|serratus|spine|pole|chest|neck|level)\b`
/** Up to `most` words of one clause, none of them in `not`. */
const WORDS = (most: number, not?: string) => String.raw`(?:${not ? `(?!(?:${not})\b)` : ""}[^\s.;:,()]+\s+){0,${most}}`
/** Never a dose: "every 2 weeks", "every third session". */
const STEP = String.raw`\s*\b(?:each|every)\s+(?:other|second|few|[@#]?\d+)\s+(?:session|week|wk|month|workout|visit)s?\b`
const RATE = String.raw`(?:${STEP}|\s*(?:(?:\/|\b(?:per|each|every|an?)\b)\s*(?:\w+\s+)?(?:session|week|wk|day|month|workout|visit|run|walk|set|min(?:ute)?|time|stage|phase)\b|\b(?:weekly|daily|monthly)\b|\bat\s+a\s+time\b))`
/** What may follow a change. A noun may not: the number may be the noun's ("reduced 10 m sprints"). */
const ENDED = String.raw`\s*(?:$|[,:)]|\b(?:than|in|with|on|after|for|when|at|during|compared|vs|versus|if|while|as|and|but|per|from|over|between|within|until|once|was|is|were|are|every|each)\b)`

const ends = (pattern: string) => new RegExp(String.raw`(?<![\w-])${pattern}$`)
const starts = (pattern: string) => new RegExp(String.raw`^[\s-]*${pattern}`)

const BEFORE = {
  /** "Increase the distance by", but not "increase the load, followed by". */
  by: ends(String.raw`(?:${ROSE}|${MOVED})\s+${WORDS(8, String.raw`\w*ed\s+by`)}by\s+${ABOUT}`),
  longerBy: ends(
    String.raw`(?:${LONGER}|up|down|(?:shorten|lengthen|extend|delay|prolong|exceed|differ)\w*)\s+by\s+${ABOUT}`,
  ),
  /** "Raise the heel by 2 cm" is where to put it. */
  place: ends(
    String.raw`(?:(?:rais|lower)\w*\s+${WORDS(6)}|(?:drop|extend)\w*\s+(?:the|your|one|each|both)\s+${WORDS(1)}${BODY}\s+)by\s+${ABOUT}`,
  ),
  /** "A reduction of", "the difference between the groups was". */
  changeOf: ends(
    String.raw`(?:${CHANGE}|losse)s?\s+(?:(?:in|between|from|among|across|for|at)\s+${WORDS(8)})?(?:of|was|were|is|are|averaged)\s+${ABOUT}`,
  ),
  dropOf: ends(String.raw`(?:drop|rise|fall)\s+(?:in\s+${WORDS(6)})?(?:of|was|is)\s+${ABOUT}`),
  difference: ends(String.raw`difference\s*[,:=(]\s*${ABOUT}`),
  increaseIs: ends(String.raw`(?:increase|decrease|reduction)\s*[:=(]\s*${ABOUT}`),
  increase: ends(String.raw`${ROSE}\s+(?!up\s+to)${ABOUT}`),
  fell: ends(String.raw`(?:ris(?:es|en)|rose|falls|fell|drops|dropped|grows|grew)\s+(?!up\s+to)${ABOUT}`),
  add: ends(String.raw`add(?:s|ed|ing)?\s+${ABOUT}`),
  extra: ends(String.raw`(?:extra|additional|another|further)\s+`),
  /** "Increase the load no more than": only for a share or a load, at a rate. "Calf raise", "slow squats" are exercises. */
  increaseIt: ends(
    String.raw`(?:${ROSE}|rais(?:es?|ing)\s+(?:the|it|your|load|weight)|(?:progress|boost|bump|climb|grow|chang)\w*)\s+${WORDS(4, "to|from|at|until|with|for|by|in|of|and|or|if|when|then")}${ABOUT}`,
  ),
  /** "At 80% higher reps": the number says where, not how much more. */
  where: /\b(?:at|past|beyond|until|in|(?<!up\s+)to)\s+[≤≥<>]?\s*$/,
}
/** A word that may stand between an amount and its change: "60% strength loss". */
const ADJECTIVE = String.raw`(?!(?:of|in|and|or|to|for|with|per|at|on|than|then|is|was|are|were|an?|the|as|by|from|no|not|after|before|until|while|when|if|but|each|every|will|may|can)\b)[a-z'’/-]+\s+`
const CHANGE_NOW = String.raw`(?:difference\b|${CHANGE}(?:${ENDED}|\s+of\b(?!\s+direction))|(?:drop|rise|fall)\s+in\b)`
const AFTER = {
  moreUnits: starts(String.raw`(?:more|less|fewer|extra|additional)\s+${UNIT}`),
  difference: starts(String.raw`difference\b`),
  moreThan: starts(`(?:(?:much|significantly|slightly)\\s+)?${MORE}\\b${ENDED}`),
  /** "30% higher risk". */
  moreOf: starts(`(?:(?:much|significantly|slightly)\\s+)?${MORE}\\b(?!\\s+${PLACE})`),
  /** Of an angle: "15° more flexion", but "60° lower pain" may be where it hurts less. */
  moreAngle: starts(String.raw`(?:more|less|extra|additional)\b`),
  change: starts(CHANGE_NOW),
  /** "60% strength loss", but not "10 m sprint improvement". */
  someChange: starts(`(?:${ADJECTIVE}){0,2}${CHANGE_NOW}`),
  /** "4 cm greater reach than", but not "10 m faster sprint than". */
  moreNounThan: starts(
    String.raw`(?:more|less|fewer|greater|larger|smaller|higher|lower|longer|shorter|deeper|wider|narrower|heavier|lighter)\s+(?!${PLACE})(?:(?!than\b)[a-z'’-]+\s+){1,3}than\b`,
  ),
  rate: new RegExp(`^${RATE}`),
  step: new RegExp(`^(?:${RATE})?${STEP}`),
  compared: /^\s*(?:vs|versus|compared|than)\b/,
  ended: new RegExp(`^${ENDED}`),
  of: /^\s*of\b/,
}
/** "(range, 2-7 mm)" after a change, or "(2-7 mm)". */
const RANGE_OF = /[(,]\s*(?:range|ranging|95\s?%\s?ci|ci)\b[^()\d]*$/
const BRACKET = /\(\s*$/

/**
 * Whether a passage clearly gives a number as a change or a difference, from the text on its two sides. What can also
 * be read as a whole amount is not one: "increase to 5 kg", "add 3 sets of rows", "less pain by 6 weeks", "a 12-week gain".
 */
function isAChange(before: string, after: string): boolean {
  const [sentence, rest] = [before.split(BREAK).at(-1)!, after.split(BREAK)[0]]
  const range = RANGE_BEFORE.exec(sentence) ?? RANGE_AFTER.exec(rest)
  const start = sentence.replace(RANGE_BEFORE, "")
  const end = rest.replace(RANGE_AFTER, "")
  if (/\bfrom\s+$/.test(start)) return false
  const own = OWN_UNIT.exec(end)
  const { share, days, minutes, sets, length, load, count, other } = own?.groups ?? {}
  const tail = end.slice(own?.[0].length ?? 0)

  const bracket = RANGE_OF.exec(start) ?? (range && /^\s*\)/.test(tail) ? BRACKET.exec(start) : null)
  if (bracket) {
    const said = start.slice(0, bracket.index)
    const last = [...said.matchAll(new RegExp(N, "g"))].at(-1)
    if (last && isAChange(said.slice(0, last.index), said.slice(last.index + last[0].length))) return true
  }

  if (BEFORE.longerBy.test(start) || BEFORE.difference.test(start) || AFTER.moreUnits.test(end)) return true
  if (!own) return (BEFORE.by.test(start) || BEFORE.changeOf.test(start)) && /^\s*(?:$|[,)])/.test(end)
  const of = AFTER.of.test(tail)
  const angle = !!share && /°|deg/.test(share)
  const extra = BEFORE.extra.test(start) && (!of || angle || !!load || !!other)
  const rate = AFTER.rate.test(tail)
  // "By 6 weeks" is mostly a date, and "a 12-week gain" a gain over 12 weeks.
  const more = AFTER.difference.test(tail) || AFTER.moreThan.test(tail) || (!angle && AFTER.moreNounThan.test(tail))
  if (days) return extra || more
  if (count) {
    const plus = /(?:^|[\n:(])\s*\+$/.test(start) && rate && !/\bof\b/.test(tail)
    return extra || more || plus || ((BEFORE.add.test(start) || BEFORE.by.test(start)) && AFTER.step.test(tail))
  }
  if ((angle || length) && BEFORE.place.test(start)) return false
  // "Reduced by 10 minutes of ice" says how.
  if (extra || BEFORE.changeOf.test(start) || (BEFORE.by.test(start) && !(minutes && of))) return true

  if (/\+\s*$/.test(start)) return rate || AFTER.compared.test(tail)
  /** "3 times" says how often, until "higher" or "more" follows. */
  const times = !!share && /^(?:x|×|times|fold)$/.test(share)
  const part = (!!share && !times) || !!other
  if (part && (BEFORE.dropOf.test(start) || BEFORE.fell.test(start))) return true
  if ((part || load || length) && BEFORE.increaseIs.test(start)) return true
  // "Increase 3 sets to 4 sets" gives two whole amounts, and "increase 3 to 4 sets" may.
  const twoAmounts = range?.[2] === "to" && (!!range[1] || !rate)
  if (!times && !twoAmounts) {
    if (BEFORE.increase.test(start)) {
      if (rate || (!minutes && AFTER.ended.test(tail)) || (of && /(?:gain|los)\w*\s+$/.test(start))) return true
    }
    if (BEFORE.add.test(start)) {
      if (rate || (!minutes && !sets && /^\s*(?:$|[,)]|(?:to|until|when|once|if|as|at)\b)/.test(tail))) return true
    }
    if (rate && (load || /%|cent/.test(share ?? "")) && BEFORE.increaseIt.test(start)) return true
  }
  if (BEFORE.where.test(start)) return false
  if (more || AFTER.change.test(tail)) return true
  if ((part || load) && AFTER.someChange.test(tail)) return true
  return !!share && (angle ? AFTER.moreAngle : AFTER.moreOf).test(tail)
}

/** How a line may say a change; its own number is "0" here. Read generously: what is let through goes to the model. */
const SAYS_CHANGE = new RegExp(
  [
    String.raw`\b(?:increas|decreas|reduc|improv|declin|worsen|shorten|lengthen|prolong|delay|diminish|lessen|shr[iau]nk|grow|grew|climb|(?:re)?gain|exceed|differ|asymmetr|uneven|mismatch|discrepan|deficit|increment|progress|ramp|boost|bump|drop|chang|narrow|widen|expand|weaken|strengthen|lack|lag|surpass|outperform|outscor|compromis|trim|remov)\w*`,
    String.raw`\b(?:add(?:s|ed|ing|itional|ition)?|another|${MORE}|lower(?:s|ed|ing)|later|earlier|sooner|than|compared|versus|vs|ris(?:es?|en|ing)|rose|fall(?:s|en|ing)?|fell|cut(?:s|ting)?|los(?:s(?:es)?|es?|t|ing)|var(?:y|ies|ied)|advanc(?:es?|ing)|within|apart|ahead|behind|beyond|away|missing|plus|previous|the\s+(?:last|other)|on\s+top|at\s+a\s+time|steps?\s+(?:of|is|are|was|were)|(?:up|down)\s+by)\b`,
    // Not the exercise: "calf raises with 5 kg", "leg raise strength", "raise the arm".
    String.raw`\braised\b|(?:\brais(?:es?|ing)\s+(?=(?:the|its|your)\b)|(?<!\b(?:${BODY}|lateral|front|[tyw])[\s-]+)\brais(?:es?|ing)\s+)(?!(?:with|for|on|at|in|and|or|from|until|is|are|(?:(?:the|your|one|both|each)\s+)?(?:arm|leg|heel|hand|hip|knee|elbow|toe|foot|trunk|chest)s?)\b)[a-z]`,
    String.raw`\b(?:is|are|was|were)\s+(?:up|down)\b`,
    String.raw`\b(?:go(?:es|ing)?|went|com(?:es?|ing)|came|mov(?:e[sd]?|ing)|tak(?:es?|en|ing)|took|bring(?:s|ing)?|push(?:es|ing)?|step(?:s|ped)?|build(?:s|ing)?|built|scal(?:e[sd]?|ing))\s+${WORDS(4)}(?:up|down)\b(?!\s+to\b)`,
    String.raw`\b(?:extend|stretch|build|step|scale)\w*\s+${WORDS(6)}by\b`,
    String.raw`\bby\s+${ABOUT}0[\s-]*${UNIT}${RATE}`,
    String.raw`\b(?:by|up|down|jump\w*)\s+${ABOUT}0[\s-]*(?:%|per ?cent|points?)`,
    String.raw`\+\s*0\s`,
    String.raw`\b0[\s-]*${UNIT}\s+${WORDS(1)}(?:up|down|off|steps?|jumps?|bumps?|gap|margin|advantage|shift)\b`,
    String.raw`\b0[\s-]*(?:x|×|times|fold)\s+(?:the|that|those|as)\b`,
  ].join("|"),
)
/** Words of that list that say no change: "more than 5 kg" is an amount, "5 kg more than" a change. */
const NO_CHANGE = new RegExp(
  [
    String.raw`(?<!\d[\s-]*(?:${UNIT})?\s*)\b(?:${MORE}|other|rather)\s+than(?=\s+(?:about\s+)?${N})`,
    String.raw`\b(?:or|and)\s+${MORE}\b|\bplus\s+or\s+minus\b|\bchange\s+of\s+direction\b|\bdrops?\s+(?:jump|land|set|squat)\w*`,
    String.raw`\blower\s+${PLACE}`,
    // What to do: "Lower for 2 s".
    String.raw`(?:^|[:,;]|\b(?:and|then|to)\b)\s*lower\s+(?:slowly|down|(?:for|over|in)\s+${ABOUT}${N})`,
  ].join("|"),
  "g",
)

const AMOUNT = String.raw`${N}[\s-]*(?:${UNIT})?(?:\s*(?:[-–—]|to|or)\s*${N}[\s-]*(?:${UNIT})?)?`
/** A change with its own amount: "cut the reps by 3", "rises 5%", but not "is added 3 times", "rises 3 weeks later". */
const VERB_AMOUNT = String.raw`(?<!\b(?:is|are|was|were|be|been|being)\s+)\b(?:${ROSE}|${MOVED}|add(?:s|ed|ing)?)\s+(?:${WORDS(6)}by\s+)?${ABOUT}(?!${N}[\s-]*(?:${DAYS}|times))${AMOUNT}`
/** "6% to 40% reduction", "10% higher". */
const AMOUNT_NOUN = String.raw`${AMOUNT}\s+(?:${ADJECTIVE}){0,2}(?:${CHANGE}s?|drop|rise|fall|${MORE})\b`
const NOUN_AMOUNT = String.raw`\b(?:${CHANGE}s?|losses|drop|rise|fall)\s+of\s+${ABOUT}${AMOUNT}`
/** A verb of its own between two amounts: the change of the one does not reach the other. "The squat", "the run" are none. */
const OWN_VERB =
  /\b(?:uses|used|did|ran|takes?|took|gives?|gave|causes|caused|leads?|led|needs|needed|reaches|reached|lasts|lasted|makes?|made|has|have|had|is|are|was|were|may|can|could|will|would|should|must|might)\b|(?:\b(?:and|then|but)|,)\s+(?:use|lift|do|run|walk|hold|perform|train|keep|let|rest|start|stay|wear)\b/
/** "The rise of 2 mm is half the slip's 4 mm", "2 mm if it is high, if not 4 mm": both are changes. */
const LIKE = /\b(?:as|like|same|half|double|than|vs|versus|against|if|when|where|unless)\b|#[23]\b/
/** The amount is the noun's ("the 4 mm slip may be a 6% loss"), not itself the change ("the 4 mm is a 6% loss"). */
const isOfANoun = (end: string) =>
  /^(?:,?\s*(?:and|but|while|whereas)\b)?\s+(?!(?:and|or|which|that|this|it|is|are|was|were|may|can|could|will|would|should|must|might)\b)[a-z]/.test(
    end.replace(OWN_UNIT, "").replace(AFTER.rate, ""),
  )
/** "And 2 mm", "and of 2 mm": the change before it is this one's too. */
const JOINED = ends(String.raw`(?:(?:\b(?:and|or|then)|[,:(&])\s+)(?:(?:is|are|was|were|of|an?|another)\s+)*${ABOUT}`)
/** "By 2 mm", "for every 2 mm", "per 2 mm". */
const SHARES = ends(String.raw`(?:by|per|every|each)\s+${ABOUT}`)

/** Both sides of a line's amount, without the changes that plainly belong to its other amounts. */
function withoutOthers(start: string, end: string): [string, string] {
  if (SHARES.test(start) || /\b(?:range|ranging|ci)\b/.test(start + end)) return [start, end]
  const left = JOINED.test(start)
    ? start
    : start.replace(new RegExp([VERB_AMOUNT, AMOUNT_NOUN, NOUN_AMOUNT].join("|"), "g"), (said, ...more) => {
        const between = start.slice(more.at(-2) + said.length)
        return OWN_VERB.test(between) && !LIKE.test(between) ? " " : said
      })
  // A verb that comes after the amount has its own: "lift 5 kg and cut the reps by 3".
  const rest = end.replace(new RegExp(VERB_AMOUNT, "g"), " ")
  const right = rest.replace(new RegExp(`${AMOUNT_NOUN}|${NOUN_AMOUNT}`, "g"), (said, ...more) => {
    const between = rest.slice(0, more.at(-2))
    return OWN_VERB.test(between) && isOfANoun(between) ? " " : said
  })
  return [left, right]
}

/** "Increased to 5 kg" gives the whole amount. */
const TO_N = ends(String.raw`(?:${ROSE}|${MOVED}|go(?:es)?|went)\s+${WORDS(3)}to\s+${ABOUT}`)

function saysAChange(before: string, after: string): boolean {
  const start = before.replace(RANGE_BEFORE, "").replace(TO_N, "")
  const sentence = withoutOthers(start.split(BREAK).at(-1)!, after.split(BREAK)[0]).join("0 ")
  // "It rose 4 mm on average. The range was 2 to 7 mm."
  const all = /\brange\b/.test(sentence) ? `${start}0 ${after}` : sentence
  return SAYS_CHANGE.test(all.replace(NO_CHANGE, " "))
}

const SCALE = /\d\s*\/\s*$/

/**
 * Whether the line gives as a whole amount a number that its passages give only as a change or a difference ("increase
 * 50 m per session", "25 days longer than"). It sees only what the words show: a change word in the line that has no number of
 * its own ("add load, then run 50 m"), or a passage that can be read both ways, leaves the line to the model.
 */
export function losesTheChange(line: string, passages: string[]): boolean {
  const given = passages.flatMap((p) => numbersIn(apart(p)))
  return numbersIn(apart(line))
    .filter(mustBeThere)
    .some(({ needs, before, after }) => {
      // The 10 of "pain 3/10" is the end of a scale: it backs no "10 s".
      const amount = OWN_UNIT.test(after) && !/^[\s-]*points?\b/.test(after)
      const places = given.filter(
        (g) =>
          needs.some((key) => g.backs.includes(key)) && !(amount && SCALE.test(g.before) && !OWN_UNIT.test(g.after)),
      )
      return places.length > 0 && places.every((g) => isAChange(g.before, g.after)) && !saysAChange(before, after)
    })
}
