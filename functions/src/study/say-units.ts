// functions/src/study/say-units.ts — the last step before a line is spoken, whoever wrote it: units, symbols and slashes
// as words. Only how a thing is said changes: no number is touched, and an abbreviation such as "HSR" stays as it is.

/** Said after 1, and after any other number. */
const UNITS: Record<string, [string, string]> = {
  km: ["kilometre", "kilometres"],
  m: ["metre", "metres"],
  cm: ["centimetre", "centimetres"],
  mm: ["millimetre", "millimetres"],
  kg: ["kilogram", "kilograms"],
  g: ["gram", "grams"],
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

const RATE = new RegExp(String.raw`(${NUMBER})\s?(${UNIT})/(${UNIT}|day|week|session|set)${END}`, "g")
const HYPHENED = new RegExp(String.raw`(${NUMBER})-(${UNIT.replace("|°", "")})${END}`, "g")
// "30s" with no space is left alone: it is also an age and a decade.
const AFTER_NUMBER = new RegExp(String.raw`(${NUMBER})(?:\s?(?!s\b)(${UNIT})|\s(s))${END}`, "g")

export function sayUnits(text: string): string {
  return (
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
      .replace(/(\d [a-z]+)\/(min|day|week|session|set)\b/g, (_, what: string, by: string) => `${what} ${per(by)}`)
      .replace(/\band\/or\b/g, "and or")
      .replace(/\bpre\/post\b/gi, (all) => `${all.slice(0, 3)} and post`)
      .replace(/([A-Za-z]{2,})\/([A-Za-z]{2,} ratio)\b/g, "$1 to $2")
      // Two words with a slash, said as a short list. "S/I", "L4/L5", "2/10" and web addresses are left alone.
      .replace(/(?<![\w./:@])([A-Za-z]{2,})\/(?=[A-Za-z]{2,})/g, "$1, ")
  )
}
