"use client"

// components/admin/study/OwnArea.tsx — adds a body area of the coach's own, or deletes one. Adding asks
// first: Study reads what it has already for it. On the Study page, and on a course's page, where the course then has it
// too. Deleting is on the area's own page.
import { useState } from "react"
import { useRouter } from "next/navigation"
import { toast } from "sonner"
import { Plus, Trash2 } from "lucide-react"
import { CostDialog } from "@/components/admin/study/CostDialog"
import { ConfirmDelete } from "@/components/admin/study/inline-controls"
import { STUDY_API, refreshAfter, studyApi } from "@/components/admin/study/study-api"
import { TAP } from "@/components/admin/study/WriteUpPanel"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { AREA_NAME_MAX, type AreaAdded, type BodyArea } from "@/lib/study/body-areas"

const foundLine = ({ area, courses }: AreaAdded) =>
  courses
    ? `"${area.label}" added. Study found it in ${courses} ${courses === 1 ? "course" : "courses"}.`
    : `"${area.label}" added. Study found no course about it yet.`

export function AddArea({ className, onAdded }: { className?: string; onAdded?: (area: BodyArea) => void }) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [name, setName] = useState("")
  const [problem, setProblem] = useState<string | null>(null)
  /** Counts the refusals: the box opens anew after each, with what he typed. */
  const [tries, setTries] = useState(0)

  return (
    <>
      <Button
        variant="outline"
        className={className ?? TAP}
        onClick={() => {
          setName("")
          setProblem(null)
          setOpen(true)
        }}
      >
        <Plus /> Add an area
      </Button>
      {open && (
        <CostDialog<AreaAdded>
          key={tries}
          title="Add area"
          question="Study will look for it in all your files."
          costUrl={`${STUDY_API}/areas`}
          url={`${STUDY_API}/areas`}
          body={() => ({ label: name })}
          ready={name.trim().length > 1}
          waiting="Looking through your files for it. This can take a minute or two."
          onClose={() => setOpen(false)}
          onDone={(answer, refused) => {
            if (!answer) {
              setProblem(refused)
              setTries((n) => n + 1)
              return
            }
            setOpen(false)
            toast.success(foundLine(answer))
            onAdded?.(answer.area)
            void refreshAfter(router)
          }}
        >
          <div className="space-y-2">
            <Label htmlFor="area-name">Name of the area</Label>
            <Input
              id="area-name"
              className={TAP}
              autoFocus
              autoComplete="off"
              maxLength={AREA_NAME_MAX}
              placeholder="For example: Calf and shin"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
            <p className="text-sm text-muted-foreground">
              Study looks through the files it has read and puts what is about this area in it. New files are sorted
              into it by themselves.
            </p>
          </div>
          <p role="alert" className={problem ? "rounded-lg bg-error/10 px-4 py-3 text-sm" : "sr-only"}>
            {problem}
          </p>
        </CostDialog>
      )}
    </>
  )
}

export function DeleteArea({ area: { code, label } }: { area: BodyArea }) {
  const router = useRouter()
  return (
    <ConfirmDelete
      name="area"
      title={`Delete "${label}"?`}
      description="Your courses, files and topics stay. Only the area goes, and its topics move to General. You can add it again."
      onConfirm={async () => {
        await studyApi(`${STUDY_API}/areas/${code}`, "DELETE")
        toast.success("Area deleted")
        router.push("/admin/study")
        // The Study page may be in the router's cache (staleTimes.dynamic) and still show the area.
        router.refresh()
      }}
      trigger={
        <Button variant="outline" className={TAP}>
          <Trash2 /> Delete area
        </Button>
      }
    />
  )
}
