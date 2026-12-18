// functions/src/study/say-units.ts — the last step before a line is spoken, whoever wrote it: units, symbols and slashes
// as words. Only how a thing is said changes: no number is touched, and an abbreviation such as "HSR" stays as it is.
// Nothing checks a line after this, so a slash it does not know stays exactly as written.

/** Said after 1, and after any other number. */
const UNITS: Record<string, [string, string]> = {
  km: ["kilometre", "kilometres"],
  m: ["metre", "metres"],
  cm: ["centimetre", "centimetres"],
  mm: ["millimetre", "millimetres"],
  kg: ["kilogram", "kilograms"],
  g: ["gram", "grams"],
  mg: ["milligram", "milligrams"],
  lb: ["pound", "pounds"],
  lbs: ["pound", "pounds"],
  h: ["hour", "hours"],
  hr: ["hour", "hours"],
  hrs: ["hour", "hours"],
  min: ["minute", "minutes"],
  mins: ["minute", "minutes"],
  s: ["second", "seconds"],
  sec: ["second", "seconds"],
  secs: ["second", "seconds"],
  ms: ["millisecond", "milliseconds"],
  Nm: ["newton metre", "newton metres"],
  N: ["newton", "newtons"],
  W: ["watt", "watts"],
  Hz: ["hertz", "hertz"],
  "°": ["degree", "degrees"],
}
// The longest first, or "mm" would be read as "m".
const UNIT = Object.keys(UNITS)
  .sort((a, b) => b.length - a.length)
  .join("|")
const NUMBER = String.raw`(?<![\w.,])(?:\d[\d,]*(?:\.\d+)?)`
const END = String.raw`(?![\w/²³])`

const per = (unit: string) => (unit === "h" ? "an hour" : `per ${UNITS[unit]?.[0] ?? unit}`)
/** "1 metre", "0.5 metres", "1.0 metre". */
const said = (n: string, unit: string) => UNITS[unit][Number(n.replace(/,/g, "")) === 1 ? 0 : 1]

/** What a dose is counted for: "10 reps/side". */
const PER = "side|leg|arm|hand|foot|limb|rep|set|session|day|week|month|year|min|minute|sec|second|hour|hr|kg"
const RATE = new RegExp(String.raw`(${NUMBER})\s?(${UNIT})/(${UNIT}|${PER})(?![\w²³]|/(?!(?:${PER})\b))`, "g")
const SLASH_PER = new RegExp(String.raw`(\w+)/(${PER})\b`, "g")
const BODY =
  /^(?:sides?|legs?|arms?|hands?|foot|feet|limbs?|shoulders?|hips?|knees?|ankles?|elbows?|wrists?|fingers?|toes?|thighs?|calf|calves|quads?|hamstrings?|glutes?|\w+ceps)$/i

/**
 * "per", when what comes before the slash is counted: a number, the word right after one ("1 rep/side"), a later plural
 * ("10 slow squats/leg"), or another "per". Two parts of the body ("2 weeks of shoulder/arm pain") are not a dose.
 */
function sayPer(text: string): string {
  const next = text.replace(SLASH_PER, (all, what: string, by: string, at: number) => {
    const before = text.slice(0, at)
    const again = /\bper $/.test(before)
    const clause = before.split(/[,;:()]|\. /).at(-1)!
    const counted = /^\d+$/.test(what) || /\d $/.test(before) || (what.endsWith("s") && /\d/.test(clause))
    return again || (counted && !BODY.test(what)) ? `${what} ${per(by)}` : all
  })
  return next === text ? text : sayPer(next)
}

const HYPHENED = new RegExp(String.raw`(${NUMBER})-(${UNIT.replace("|°", "")})${END}`, "g")
// "30s" with no space is left alone: it is also an age and a decade.
const AFTER_NUMBER = new RegExp(String.raw`(${NUMBER})(?:\s?(?!s\b)(${UNIT})|\s(s))${END}`, "g")

export function sayUnits(text: string): string {
  return sayPer(
    text
      .replace(/\s*(?:\+\/-|±)\s*/g, " plus or minus ")
      .replace(/≤\s*/g, "at most ")
      .replace(/≥\s*/g, "at least ")
      .replace(/(\d)\s*×(?:\s*(?=[\w]))?/g, "$1 times ")
      .replace(/ times +(?=\/|$|[.,;:)])/g, " times")
      .replace(/(\d)\s*%/g, "$1 percent")
      .replace(/\bkm\/h\b/g, (unit, at: number, all: string) =>
        /\d\s?$/.test(all.slice(0, at)) ? unit : "kilometres an hour",
      )
      .replace(RATE, (_, n: string, unit: string, by: string) => `${n} ${said(n, unit)} ${per(by)}`)
      .replace(HYPHENED, (_, n: string, unit: string) => `${n}-${UNITS[unit][0]}`)
      .replace(AFTER_NUMBER, (_, n: string, unit?: string, s?: string) => `${n} ${said(n, (unit ?? s)!)}`)
      .replace(/\band\/or\b/g, "and or")
      .replace(/\bpre\/post\b/gi, (all) => `${all.slice(0, 3)} and post`)
      .replace(/([A-Za-z]{2,})\/([A-Za-z]{2,} ratio)\b/g, "$1 to $2"),
  )
}
