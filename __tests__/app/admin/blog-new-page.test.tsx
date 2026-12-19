// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest"
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react"
import { hydrateRoot } from "react-dom/client"
import { renderToString } from "react-dom/server"

vi.mock("@/lib/permissions/guard", () => ({ requirePermission: async () => ({ user: { id: "u1" } }) }))
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }) }))
// It subscribes to Firebase.
vi.mock("@/hooks/use-ai-job", () => ({ useAiJob: () => ({ status: "pending", result: null, reset: vi.fn() }) }))
/** The text that the real form was given, each time it was drawn. */
const drawnWith = vi.hoisted(() => [] as (string | undefined)[])
vi.mock("@/components/admin/blog/BlogPostForm", async (original) => {
  const { BlogPostForm } = await original<typeof import("@/components/admin/blog/BlogPostForm")>()
  return {
    BlogPostForm: (props: Parameters<typeof BlogPostForm>[0]) => {
      drawnWith.push(props.initialPrompt)
      return <BlogPostForm {...props} />
    },
  }
})

import NewBlogPostPage from "@/app/(admin)/admin/blog/new/page"
import { BLOG_WRITER_WITH_OUTLINE, keepOutline } from "@/lib/study/outline-handover"

const OUTLINE = "Wall slides & walls\n\nCover these points:\n- What they train"
const pageAt = (address: string) =>
  NewBlogPostPage({ searchParams: Promise.resolve(Object.fromEntries(new URL(address, "http://x").searchParams)) })
const open = async (address: string) => render(await pageAt(address))
const dialog = () => screen.queryByRole("dialog")
const box = () => screen.getByPlaceholderText(/^e\.g\., Recovery strategies/) as HTMLTextAreaElement
const openByHand = () => fireEvent.click(screen.getByRole("button", { name: "Generate with AI" }))

beforeEach(() => {
  sessionStorage.clear()
  // The editor says something about its extensions every time.
  vi.spyOn(console, "warn").mockImplementation(() => {})
})
afterEach(() => vi.restoreAllMocks())

describe("the new blog post page", () => {
  it("opens with the outline that the gap list kept, high enough to read all of it, and again after a reload", async () => {
    keepOutline(OUTLINE)
    for (const _time of ["first", "reload"]) {
      await open(BLOG_WRITER_WITH_OUTLINE)
      expect(dialog()).toBeTruthy()
      expect(box().value).toBe(OUTLINE)
      expect(box().rows).toBe(14)
      cleanup()
    }
  })

  it("has only a mark in its address", () => {
    expect(BLOG_WRITER_WITH_OUTLINE).toBe("/admin/blog/new?outline=study")
  })

  it.each([
    ["without the mark, also when an outline is kept", "/admin/blog/new", () => void keepOutline(OUTLINE)],
    ["with another mark", "/admin/blog/new?outline=x", () => void keepOutline(OUTLINE)],
    ["with the mark and nothing kept, as in a new tab", BLOG_WRITER_WITH_OUTLINE, () => {}],
    [
      "with the mark in a browser that does not give it back",
      BLOG_WRITER_WITH_OUTLINE,
      () =>
        void vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
          throw new DOMException("no", "SecurityError")
        }),
    ],
  ])("is empty %s", async (_when, address, prepare) => {
    prepare()
    await open(address)
    expect(screen.getByRole("heading", { name: "New Blog Post" })).toBeTruthy()
    expect(dialog()).toBeNull()
    openByHand()
    expect(box().value).toBe("")
    expect(box().rows).toBe(3)
  })

  it("still takes a text from its address", async () => {
    await open("/admin/blog/new?prompt=Ice")
    expect(box().value).toBe("Ice")
  })

  it("is drawn the same by the server, which has no outline, and by the browser at first", async () => {
    const page = await pageAt(BLOG_WRITER_WITH_OUTLINE)
    const root = document.body.appendChild(document.createElement("div"))
    root.innerHTML = renderToString(page)
    keepOutline(OUTLINE)
    const problems = vi.spyOn(console, "error").mockImplementation(() => {})
    const onRecoverableError = vi.fn()
    drawnWith.length = 0
    const app = await act(async () => hydrateRoot(root, page, { onRecoverableError }))
    expect(drawnWith[0]).toBeUndefined()
    expect(box().value).toBe(OUTLINE)
    expect(problems).not.toHaveBeenCalled()
    expect(onRecoverableError).not.toHaveBeenCalled()
    await act(async () => app.unmount())
    root.remove()
  })
})
