"use client"

// components/admin/study/PrintBar.tsx — the top of a print page, which is not on the paper. The print box opens by itself
// once the page is ready.
import { useEffect } from "react"
import { Printer } from "lucide-react"
import { Button } from "@/components/ui/button"

export function PrintBar({ ready, waiting, hint }: { ready: boolean; waiting: string; hint: string }) {
  // After the render that says so, so that a picture that failed is off the page by then.
  useEffect(() => {
    if (ready) window.print()
  }, [ready])

  return (
    <div className="mb-6 flex flex-wrap items-center justify-between gap-3 print:hidden">
      <p role="status" className="text-sm text-muted-foreground">
        {ready ? `If the print box did not open, press the button. ${hint}` : waiting}
      </p>
      <Button className="h-11 md:h-9" onClick={() => window.print()}>
        <Printer aria-hidden="true" /> Print or save as PDF
      </Button>
    </div>
  )
}
