"use client"

// components/admin/study/SearchBox.tsx — the box to search the courses with: on the Study page, where it opens the
// search page, and on that page itself.
import { useState, type Ref } from "react"
import { useRouter } from "next/navigation"
import { Search } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { TAP } from "@/components/admin/study/WriteUpPanel"
import { SEARCH_MAX, SEARCH_MIN } from "@/lib/study/search"
import { keepSearch, SEARCH_PAGE } from "@/lib/study/search-handover"
import { cn } from "@/lib/utils"

export function SearchBox({
  ref,
  words,
  busy = false,
  onChange,
  onSearch,
}: {
  ref?: Ref<HTMLInputElement>
  words: string
  /** A search is on its way. */
  busy?: boolean
  onChange: (words: string) => void
  onSearch: () => void
}) {
  const tooShort = words.trim().length < SEARCH_MIN
  return (
    <form
      role="search"
      className="max-w-2xl space-y-2"
      onSubmit={(e) => {
        e.preventDefault()
        if (!tooShort) onSearch()
      }}
    >
      <Label htmlFor="search-words" className="text-base font-semibold text-primary">
        Search your courses
      </Label>
      <div className="flex gap-2">
        {/* Never a name: pressed before React is listening, the browser would put his words in the address. */}
        <Input
          ref={ref}
          id="search-words"
          type="search"
          enterKeyHint="search"
          autoComplete="off"
          placeholder="A word, a test, an exercise"
          className={cn(TAP, "bg-white placeholder:text-sm read-only:opacity-60")}
          maxLength={SEARCH_MAX}
          readOnly={busy}
          value={words}
          onChange={(e) => onChange(e.target.value)}
        />
        <Button type="submit" className={TAP} disabled={busy || tooShort}>
          {/* At 360 wide the words in the empty box need its room. */}
          <Search className="max-sm:hidden" /> Search
        </Button>
      </div>
    </form>
  )
}

export function HomeSearch() {
  const router = useRouter()
  const [words, setWords] = useState("")
  return (
    <SearchBox
      words={words}
      onChange={setWords}
      onSearch={() => {
        keepSearch({ words })
        router.push(SEARCH_PAGE)
      }}
    />
  )
}
