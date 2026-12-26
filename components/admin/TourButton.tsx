"use client"

import { HelpCircle } from "lucide-react"
import { Button } from "@/components/ui/button"

interface TourButtonProps {
  onClick: () => void
}

export function TourButton({ onClick }: TourButtonProps) {
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      // It stands beside a box's title. On a phone a long title pushes it to the edge, under the 44 px around the X.
      className="size-7 shrink-0 text-muted-foreground hover:text-primary max-md:mr-8"
      onClick={onClick}
      title="Field guide"
    >
      <HelpCircle className="size-4" />
    </Button>
  )
}
