// components/admin/study/next-row.ts — where the keyboard goes when the button he pressed takes its row off a list.
import { useEffect, useRef, type RefObject } from "react"

/**
 * Call what it returns with the button, as it is pressed. When that button has left the page, the focus goes to the
 * button with the same `name` in the next row, else in the one before, else to the list's `filter`. Not when he has
 * gone somewhere else in the meantime. That button can be far down the list: the page goes there with a keyboard only.
 */
export function useNextRow(filter: RefObject<HTMLElement | null>) {
  const going = useRef<{ pressed: HTMLElement; next: (HTMLElement | null)[]; keyboard: boolean } | null>(null)

  useEffect(() => {
    const forget = () => void (going.current = null)
    document.addEventListener("pointerdown", forget, true)
    return () => document.removeEventListener("pointerdown", forget, true)
  }, [])

  // After every drawing: the row goes when the new list is here, not when the answer is.
  useEffect(() => {
    if (!going.current || going.current.pressed.isConnected) return
    const { next, keyboard } = going.current
    going.current = null
    if (document.activeElement !== document.body) return
    next.find((b) => b?.isConnected && !b.matches(":disabled"))?.focus({ preventScroll: !keyboard })
  })

  return (pressed: HTMLButtonElement | null) => {
    const on = document.activeElement
    // Some browsers do not give the focus to a button that the mouse presses.
    if (!pressed || !on || on === document.body) return
    const same = [...(pressed.closest("table")?.querySelectorAll<HTMLElement>(`button[name="${pressed.name}"]`) ?? [])]
    const at = same.indexOf(pressed)
    going.current = {
      pressed,
      next: [...same.slice(at + 1), ...same.slice(0, at).reverse(), filter.current],
      keyboard: on.matches(":focus-visible"),
    }
  }
}
