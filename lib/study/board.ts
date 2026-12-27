// lib/study/board.ts — what is on an arrange board: groups, and the group that each item is in. Pure; the organize pages
// and the upload box share it.
import type { StudyArrangement } from "@/lib/validators/study"
import { titleKey } from "@/lib/study/topics"

export interface BoardGroup {
  id: string
  title: string
  /** A course he has already: its name can't be changed here. */
  named?: boolean
  /** What is in it that can't be moved here. Such a group can't be removed. */
  stays?: string
}
export interface BoardItem {
  id: string
  name: string
  /** A line under its name. */
  under?: string
}
export interface Board {
  groups: BoardGroup[]
  /** The group of each item. Null when it is in none. */
  place: Record<string, string | null>
}
/** What Study suggests: `items` are places in the list of ids that was sent. */
export interface Suggestion {
  groups: { title: string; items: number[] }[]
}

const newId = () => crypto.randomUUID()

export const withNewGroup = (board: Board, id = newId(), item?: string): Board => ({
  groups: [...board.groups, { id, title: "" }],
  place: item ? { ...board.place, [item]: id } : board.place,
})

export const withoutGroup = (board: Board, id: string): Board => ({
  groups: board.groups.filter((g) => g.id !== id),
  place: Object.fromEntries(Object.entries(board.place).map(([item, g]) => [item, g === id ? null : g])),
})

export const looseIn = (board: Board, items: BoardItem[]) => items.filter((i) => !board.place[i.id])

/**
 * The board as suggested. `ids` is what was asked about, and goes where the suggestion puts it, or in none. `anew`: only
 * the groups that can't be removed stay. A group that was on the board keeps its id, so that what points to it still does.
 */
export function withSuggestion(board: Board, ids: string[], { groups: said }: Suggestion, anew: boolean): Board {
  const groups = anew ? board.groups.filter((g) => g.stays) : [...board.groups]
  const place = { ...board.place }
  for (const id of ids) place[id] = null
  for (const { title, items } of said) {
    const called = (g: BoardGroup) => titleKey(g.title) === titleKey(title)
    let group = groups.find(called)
    if (!group) groups.push((group = board.groups.find(called) ?? { id: newId(), title }))
    for (const i of items) if (ids[i]) place[ids[i]] = group.id
  }
  return { groups, place }
}

export const toArrangement = (board: Board, items: BoardItem[]): StudyArrangement => ({
  groups: board.groups.map(({ id, title }) => ({
    id,
    title: title.trim(),
    items: items.filter((i) => board.place[i.id] === id).map((i) => i.id),
  })),
  rest: looseIn(board, items).map((i) => i.id),
})
