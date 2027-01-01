// components/admin/study/next-row.ts — where the keyboard goes when the button he pressed takes its row off a list.
import { useEffect, useRef, type RefObject } from "react"

/**
 * Call what it returns with the button, as it is pressed. When that button has left the page, the focus goes to the
 * button with the same `name` in the next row, else in the one before, else to `filter`, which stays on the page. The
 * rows are those of the table, or of what has `data-rows`. Not when he has gone somewhere else in the meantime.
 */
export function useNextRow(filter: RefObject<HTMLElement | null>) {
  const going = useRef<{ pressed: HTMLElement; next: (HTMLElement | null)[] } | null>(null)

  useEffect(() => {
    const forget = () => void (going.current = null)
    document.addEventListener("pointerdown", forget, true)
    return () => document.removeEventListener("pointerdown", forget, true)
  }, [])

  // After every drawing: the row goes when the new list is here, not when the answer is.
  useEffect(() => {
    if (!going.current || going.current.pressed.isConnected) return
    const { next } = going.current
    going.current = null
    if (document.activeElement === document.body) next.find((b) => b?.isConnected && !b.matches(":disabled"))?.focus()
  })

  return (pressed: HTMLButtonElement | null) => {
    // Only for a keyboard. After a press with the mouse he would not see where the focus is, and the space bar, which
    // scrolls a page, would press that button.
    if (!pressed || !document.activeElement?.matches(":focus-visible")) return
    const rows = pressed.closest("table, [data-rows]")
    const same = [...(rows?.querySelectorAll<HTMLElement>(`button[name="${pressed.name}"]`) ?? [])]
    const at = same.indexOf(pressed)
    going.current = { pressed, next: [...same.slice(at + 1), ...same.slice(0, at).reverse(), filter.current] }
  }
}
