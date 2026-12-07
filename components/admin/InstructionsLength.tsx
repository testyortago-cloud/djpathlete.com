import { MAX_COACH_INSTRUCTIONS } from "@/lib/validators/ai-generation"

/**
 * The instructions box's length against the server's limit. The Templates and Enhance buttons write the box
 * directly, past the textarea's maxLength, so this count is what keeps an over-long text visible. Pair it with
 * Generate disabled while `text.length > MAX_COACH_INSTRUCTIONS`.
 */
export function InstructionsLength({ text }: { text: string }) {
  const over = text.length > MAX_COACH_INSTRUCTIONS
  return (
    <p className={over ? "text-xs font-medium text-destructive" : "text-xs text-muted-foreground"}>
      {text.length.toLocaleString("en-US")} / {MAX_COACH_INSTRUCTIONS.toLocaleString("en-US")} characters
      {over && " — too long to generate. Shorten it or remove a template."}
    </p>
  )
}
