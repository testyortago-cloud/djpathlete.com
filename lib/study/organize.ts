// lib/study/organize.ts — asks Haiku how to group things by subject: courses in folders, a course's files in modules, or
// files he is about to upload in courses. It only suggests: the page shows it, and nothing changes before he saves.
// Server only.
import { MODEL_HAIKU } from "@/lib/ai/models"
import { toOpenRouterModel } from "@/lib/ai/openrouter"
import { addCost, askStudyModel, HAIKU_PRICE, parseJsonObject } from "@/lib/study/ask-model"
import type { StudyOrganizeSuggestInput } from "@/lib/validators/study"
import { cleanTitle, titleKey } from "@/lib/study/topics"

export type SortKind = StudyOrganizeSuggestInput["kind"]
export interface ToSort {
  name: string
  /** What it is about, when Study has read it. */
  about?: string
}
export interface SuggestedGroup {
  title: string
  /** Places in the list that was asked about, from 0. */
  items: number[]
}

/** The route's maxDuration leaves room for it (tested). */
export const SORT_LIMIT_MS = 90_000
const TITLE_MAX = 200

/** How to use what is there: a folder or a module is for a subject, so what is near it fits. */
const BY_SUBJECT = "for whatever fits in it"
const KINDS: Record<SortKind, { group: string; task: string; rules: string; useOne: string }> = {
  courses: {
    group: "folder",
    task: "Below are courses in the library. Put them in folders, so that courses about the same subject are together.",
    rules: `- A folder is for two courses or more. Look for a wider subject that two courses share before you leave one out.
- Name a folder after what its courses are about, such as a part of the body, a kind of injury or a kind of training.`,
    useOne: BY_SUBJECT,
  },
  files: {
    group: "module",
    task: "Below are the files of one course. Put them in modules, the parts of a course, so that files about the same subject are together. Give the modules in the order to study them.",
    rules: `- When the names say which week, part, day or module a file is from, use those as the modules.
- Otherwise make a few wide modules, each for a subject that several files share, and name it after that subject. A module for one file is no help: put that file in the module nearest to it.
- Leave out a file only when it fits nowhere.`,
    useOne: BY_SUBJECT,
  },
  upload: {
    group: "course",
    task: "Below are the names of files that are about to be added to the library. Say which course each file belongs to. Files that look like parts of the same course go together.",
    rules: `- Take a new course's title from the names of its files, without numbers, dates, file endings and words like "final", "copy", "module" or "course".
- Do not put files together only because they are about the same part of the body: two courses can be.
- Leave out a file whose name does not say what it is, such as "IMG 2231" or "scan 4".`,
    useOne:
      "only for a file whose name says that it is a part of that very course. The same part of the body is not enough",
  },
}

const prompt = (kind: SortKind, items: ToSort[], there: string[]) => {
  const { group, task, rules, useOne } = KINDS[kind]
  return `A sports-rehab coach keeps a private library of courses that the coach has taken. ${task}

- Give each ${group} a title of 1 to 6 plain words, with a capital on the first word only, apart from names and abbreviations.
- Every number goes in one ${group} at most.
${rules}${
    there.length
      ? `\n- These are there already: ${JSON.stringify(there)}. Use one, with exactly that title, ${useOne}. Make a new ${group} for the rest.`
      : ""
  }
Answer with strict JSON only, no markdown: {"groups":[{"title":"...","items":[1,4]}]}

${items.map(({ name, about }, i) => `[${i + 1}] ${JSON.stringify(about ? `${name}. About: ${about}` : name)}`).join("\n")}`
}

/**
 * What can be used of the answer: every item once at most, one group a title, none that is empty, and no new folder for
 * one course. Null when none of it can be read.
 */
export function readGroups(kind: SortKind, answer: string, howMany: number, there: string[]): SuggestedGroup[] | null {
  const said = parseJsonObject(answer)?.groups
  if (!Array.isArray(said)) return null
  const used = new Set<number>()
  const groups = new Map<string, SuggestedGroup>()
  for (const g of said as ({ title?: unknown; items?: unknown } | null)[]) {
    if (typeof g?.title !== "string" || !Array.isArray(g.items)) continue
    const title = cleanTitle(g.title).slice(0, TITLE_MAX)
    const items = g.items
      .map((n) => (n as number) - 1)
      .filter((i) => Number.isInteger(i) && i >= 0 && i < howMany && !used.has(i) && used.add(i))
    if (!title || !items.length) continue
    const key = titleKey(title)
    const same = groups.get(key)
    if (same) same.items.push(...items)
    else groups.set(key, { title: there.find((t) => titleKey(t) === key) ?? title, items })
  }
  return [...groups.values()].filter((g) => kind !== "courses" || g.items.length > 1 || there.includes(g.title))
}

/** `there`: the titles on his screen that something may be put in. Throws with what was spent when it can't be done. */
export async function suggestGroups(
  kind: SortKind,
  items: ToSort[],
  there: string[],
  signal: AbortSignal,
): Promise<{ groups: SuggestedGroup[]; costUsd: number }> {
  let costUsd = 0
  const body = {
    model: toOpenRouterModel(MODEL_HAIKU),
    // A number is about 3 tokens, and a title 10.
    max_tokens: 1_000 + items.length * 8,
    reasoning: { enabled: false },
    messages: [{ role: "user", content: prompt(kind, items, there) }],
  }
  for (let tries = 0; tries < 2; tries++) {
    const answer = await askStudyModel(body, HAIKU_PRICE, signal, SORT_LIMIT_MS, true).catch((err) => {
      throw addCost(err, costUsd)
    })
    costUsd += answer.costUsd
    const groups = answer.cutOff ? null : readGroups(kind, answer.content, items.length, there)
    if (groups) return { groups, costUsd }
  }
  throw addCost(new Error("[study] no readable answer about how to group things"), costUsd)
}
