import { vi } from "vitest"

/**
 * What has the focus has it from the keyboard, as a browser says of it. jsdom looks at the last event, and before our
 * code runs that is the click, also for Enter: it answers as for a mouse. Undone by vi.restoreAllMocks().
 */
export function withKeyboard() {
  const matches = Element.prototype.matches
  vi.spyOn(Element.prototype, "matches").mockImplementation(function (this: Element, css) {
    if (css !== ":focus-visible") return matches.call(this, css)
    return this === document.activeElement && this !== document.body
  })
}
