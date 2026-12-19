"use client"

import { useEffect } from "react"

/**
 * On a page that links go to a place of: goes to the place after the # once the page is there. Next and the browser go to
 * it once too, but on the loading page, which does not have it. The # is then taken out of the address: with it, a browser
 * that goes back to the page goes to the place, and not to where he was.
 */
export function GoToPlace() {
  useEffect(() => {
    const place = document.getElementById(window.location.hash.slice(1))
    if (!place) return
    place.scrollIntoView()
    window.history.replaceState(null, "", window.location.pathname + window.location.search)
  }, [])
  return null
}
