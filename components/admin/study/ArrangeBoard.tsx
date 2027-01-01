"use client"

// components/admin/study/ArrangeBoard.tsx — a card a group with what is in it. Drag an item to another card, or use its
// "Move to…", which is also the way with a keyboard. It saves nothing: whoever shows it holds the board. On the organize
// pages (Arrange.tsx) and in the upload box (StudyUploader.tsx).
import { useState, type ReactNode } from "react"
import {
  DndContext,
  PointerSensor,
  pointerWithin,
  useDraggable,
  useDroppable,
  useSensor,
  useSensors,
} from "@dnd-kit/core"
import { Folder, FolderInput, FolderPlus, GripVertical, Trash2, X } from "lucide-react"
import { TAP } from "@/components/admin/study/WriteUpPanel"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { Input } from "@/components/ui/input"
import { looseIn, withNewGroup, withoutGroup, type Board, type BoardGroup, type BoardItem } from "@/lib/study/board"
import { cn } from "@/lib/utils"

export interface BoardWords {
  /** "folder" */
  group: string
  /** "Not in a folder" */
  none: string
}

const NONE = "none"
const moveButton = (id: string) => `move-${id}`
const nameBox = (id: string) => `name-${id}`
const NEW_GROUP = "study-new-group"
/** Once the page shows the change: the thing to focus is not there before that. */
export const focusSoon = (id: string, how?: FocusOptions) => setTimeout(() => document.getElementById(id)?.focus(how))

export function ArrangeBoard({
  board,
  items,
  others = [],
  words,
  onChange,
  onTakeOff,
}: {
  board: Board
  items: BoardItem[]
  /** Groups that are not on the board, which an item can be moved to. */
  others?: BoardGroup[]
  words: BoardWords
  onChange: (board: Board) => void
  /** Takes an item off the list altogether. Only where nothing is saved yet. */
  onTakeOff?: (item: string, pressed: HTMLButtonElement) => void
}) {
  // On a phone the handle starts it, so that the page still scrolls under a finger.
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }))
  const [said, setSaid] = useState("")
  const away = others.filter((o) => !board.groups.some((g) => g.id === o.id))
  const titleOf = (id: string | null) =>
    [...board.groups, ...away].find((g) => g.id === id)?.title || `the new ${words.group}`

  function move(item: string, to: string | null) {
    if ((board.place[item] ?? null) === to) return
    onChange({
      groups: [...board.groups, ...away.filter((g) => g.id === to)],
      place: { ...board.place, [item]: to },
    })
    const name = items.find((i) => i.id === item)?.name
    setSaid(to ? `${name} moved to ${titleOf(to)}.` : `${name}: ${words.none.toLowerCase()}.`)
  }
  function remove(group: BoardGroup) {
    onChange(withoutGroup(board, group.id))
    const full = items.some((i) => board.place[i.id] === group.id)
    setSaid(
      `${group.title || `The new ${words.group}`} ${group.named ? "taken off this list" : "removed"}.` +
        (full ? ` What was in it is ${words.none.toLowerCase()}.` : ""),
    )
    // The button he pressed is gone. The page stays where it is: this one is under all the cards.
    focusSoon(NEW_GROUP, { preventScroll: true })
  }
  function addGroup(item?: string) {
    const id = crypto.randomUUID()
    onChange(withNewGroup(board, id, item))
    focusSoon(nameBox(id))
  }

  const row = (item: BoardItem) => (
    <ItemRow
      key={item.id}
      item={item}
      groups={[...board.groups, ...away].filter((g) => g.id !== board.place[item.id])}
      loose={!board.place[item.id]}
      words={words}
      onMove={(to) => move(item.id, to)}
      onNew={() => addGroup(item.id)}
      onTakeOff={onTakeOff && ((pressed) => onTakeOff(item.id, pressed))}
    />
  )
  const loose = looseIn(board, items)

  return (
    <DndContext
      id="study-arrange"
      sensors={sensors}
      collisionDetection={pointerWithin}
      onDragEnd={({ active, over }) => over && move(String(active.id), over.id === NONE ? null : String(over.id))}
    >
      <p role="status" className="sr-only">
        {said}
      </p>
      <div className="grid items-start gap-4 md:grid-cols-2">
        {board.groups.map((group) => (
          <Card
            key={group.id}
            id={group.id}
            label={group.title || `New ${words.group}`}
            header={
              <>
                <Folder className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
                {group.named ? (
                  <h3 className="min-w-0 flex-1 py-2 text-sm font-semibold text-primary wrap-anywhere">
                    {group.title}
                    <span className="block text-xs font-normal text-muted-foreground">Already in your library</span>
                  </h3>
                ) : (
                  <Input
                    id={nameBox(group.id)}
                    className={cn(TAP, "min-w-0 flex-1 font-semibold text-primary")}
                    aria-label={`Name of the ${words.group}`}
                    placeholder={`Name of the ${words.group}`}
                    maxLength={200}
                    value={group.title}
                    onChange={(e) =>
                      onChange({
                        ...board,
                        groups: board.groups.map((g) => (g.id === group.id ? { ...g, title: e.target.value } : g)),
                      })
                    }
                  />
                )}
                {!group.stays && (
                  <Button
                    variant="ghost"
                    size="icon"
                    className="size-11 shrink-0 text-muted-foreground md:size-9"
                    aria-label={`Remove ${group.title || `the new ${words.group}`}${group.named ? " from this list" : ""}`}
                    title={
                      group.named
                        ? `Take it off this list. The ${words.group} stays in your library.`
                        : `Remove this ${words.group}. What is in it stays.`
                    }
                    onClick={() => remove(group)}
                  >
                    {/* A bin on a course he has would look like deleting it. */}
                    {group.named ? <X className="size-4" /> : <Trash2 className="size-4" />}
                  </Button>
                )}
              </>
            }
          >
            {items.filter((i) => board.place[i.id] === group.id).map(row)}
            {group.stays && <li className="px-4 py-2.5 text-sm text-muted-foreground">{group.stays}</li>}
          </Card>
        ))}
        <Card
          id={NONE}
          label={words.none}
          className="border-dashed bg-surface/50 shadow-none"
          header={<h3 className="py-2 text-sm font-semibold text-primary">{words.none}</h3>}
        >
          {loose.map(row)}
        </Card>
      </div>
      <Button id={NEW_GROUP} variant="outline" className={cn(TAP, "mt-4")} onClick={() => addGroup()}>
        <FolderPlus /> New {words.group}
      </Button>
    </DndContext>
  )
}

function Card({
  id,
  label,
  header,
  className,
  children,
}: {
  id: string
  label: string
  header: ReactNode
  className?: string
  children: ReactNode
}) {
  const { setNodeRef, isOver } = useDroppable({ id })
  const empty = !(Array.isArray(children) ? children.flat() : [children]).some(Boolean)
  return (
    <section
      ref={setNodeRef}
      aria-label={label}
      className={cn(
        "rounded-xl border border-border bg-white shadow-sm",
        className,
        isOver && "border-solid border-primary ring-2 ring-primary/30",
      )}
    >
      <div className="flex items-center gap-2 border-b border-border px-4 py-2">{header}</div>
      {empty ? (
        <p className="px-4 py-3 text-sm text-muted-foreground">Nothing here.</p>
      ) : (
        <ul className="divide-y divide-border">{children}</ul>
      )}
    </section>
  )
}

function ItemRow({
  item,
  groups,
  loose,
  words,
  onMove,
  onNew,
  onTakeOff,
}: {
  item: BoardItem
  /** The other ones. */
  groups: BoardGroup[]
  loose: boolean
  words: BoardWords
  onMove: (to: string | null) => void
  onNew: () => void
  onTakeOff?: (pressed: HTMLButtonElement) => void
}) {
  const { listeners, setNodeRef, transform, isDragging } = useDraggable({ id: item.id })
  return (
    <li
      ref={setNodeRef}
      style={transform ? { transform: `translate(${transform.x}px, ${transform.y}px)` } : undefined}
      className={cn(
        "flex items-center gap-2 bg-white px-4 py-1.5 text-sm last:rounded-b-xl max-md:pr-2",
        // With two buttons the name has no room beside them on a phone: they go under it.
        onTakeOff && "max-sm:flex-wrap max-sm:gap-y-0",
        isDragging && "relative z-50 rounded-lg shadow-lg ring-1 ring-border",
      )}
    >
      {/* For a mouse or a finger. The menu does the same with a keyboard, and says what it does. */}
      <span
        aria-hidden="true"
        className="-ml-2 cursor-grab touch-none rounded p-1 text-muted-foreground hover:bg-surface active:cursor-grabbing max-md:-ml-3 max-md:p-3"
        {...listeners}
      >
        <GripVertical className="size-4" />
      </span>
      <span className={cn("min-w-0 flex-1 wrap-anywhere", onTakeOff && "max-sm:basis-[calc(100%-3rem)]")}>
        {item.name}
        {item.under && <span className="block text-xs text-muted-foreground">{item.under}</span>}
      </span>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            id={moveButton(item.id)}
            variant="ghost"
            size="sm"
            aria-label={`Move ${item.name}`}
            className={cn("shrink-0 text-muted-foreground max-md:h-11 max-md:px-2", onTakeOff && "max-sm:ml-auto")}
          >
            <FolderInput className="size-4 max-md:hidden" />
            <span>
              Move<span className="max-md:hidden"> to…</span>
            </span>
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          className="max-h-80 max-w-72 overflow-y-auto max-md:[&_[role=menuitem]]:min-h-11"
          // The row is in another card by now, so its button is a new one. A new group's name box is focused instead.
          onCloseAutoFocus={(e) => {
            e.preventDefault()
            if (!(document.activeElement instanceof HTMLInputElement)) focusSoon(moveButton(item.id))
          }}
        >
          {groups.map((g) => (
            <DropdownMenuItem key={g.id} className="wrap-anywhere" onSelect={() => onMove(g.id)}>
              {g.title || `New ${words.group}`}
            </DropdownMenuItem>
          ))}
          {!loose && <DropdownMenuItem onSelect={() => onMove(null)}>{words.none}</DropdownMenuItem>}
          {(groups.length > 0 || !loose) && <DropdownMenuSeparator />}
          <DropdownMenuItem onSelect={onNew}>
            <FolderPlus /> New {words.group}…
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {onTakeOff && <TakeOffButton name={item.name} onPress={onTakeOff} />}
    </li>
  )
}

/** The cross at the end of a row that is not saved yet. Here, because the upload box has its rows on the board or not. */
export function TakeOffButton({
  name,
  disabled,
  onPress,
}: {
  name: string
  disabled?: boolean
  onPress: (pressed: HTMLButtonElement) => void
}) {
  return (
    <Button
      name="take-off"
      variant="ghost"
      size="icon"
      className="size-11 shrink-0 text-muted-foreground md:size-8"
      aria-label={`Take ${name} off the list`}
      title="Take it off the list"
      disabled={disabled}
      onClick={(e) => onPress(e.currentTarget)}
    >
      <X className="size-4" />
    </Button>
  )
}
