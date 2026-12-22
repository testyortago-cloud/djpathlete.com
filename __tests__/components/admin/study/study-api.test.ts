// What a Study page says when no answer comes.
import { describe, it, expect, vi, afterEach } from "vitest"
import { messageOf, statusOf, studyApi } from "@/components/admin/study/study-api"

const answers = (res: () => Response | Promise<Response>) => vi.stubGlobal("fetch", async () => res())
const ask = () =>
  studyApi("/x", "POST", {}).then(
    (data) => ({ data }),
    (err: unknown) => ({ err }),
  )
afterEach(() => vi.unstubAllGlobals())

describe("studyApi", () => {
  it.each([
    ["no connection", () => Promise.reject(new TypeError("Failed to fetch"))],
    ["an answer that broke off half way", () => new Response('{"cour')],
    ["the page of a wifi that wants a login first", () => new Response("<html>")],
  ])("with %s it says what to do, not the browser's own words", async (_what, res) => {
    answers(res)
    const { err } = (await ask()) as { err: unknown }
    expect(messageOf(err)).toBe("No answer came back. Check your connection, then try again.")
    expect(statusOf(err)).toBeUndefined()
    // The upload of a big file goes on by itself after one of these: retryWhileDown.
    expect(err).toBeInstanceOf(TypeError)
  })

  it("gives the answer, or nothing when there is nothing to say", async () => {
    answers(() => Response.json({ id: 1 }))
    expect(await ask()).toEqual({ data: { id: 1 } })
    answers(() => new Response(null, { status: 204 }))
    expect(await ask()).toEqual({ data: null })
  })

  // Without a status: a page that can't say what became of it then says so, as with no answer.
  it("a refusal keeps its own words, and a host that fails with its own page is no answer", async () => {
    answers(() => Response.json({ error: "That file is empty." }, { status: 400 }))
    const refused = (await ask()) as { err: unknown }
    expect([messageOf(refused.err), statusOf(refused.err)]).toEqual(["That file is empty.", 400])
    answers(() => Response.json({ error: "The AI balance is empty." }, { status: 502 }))
    const broken = (await ask()) as { err: unknown }
    expect([messageOf(broken.err), statusOf(broken.err)]).toEqual(["The AI balance is empty.", 502])
    answers(() => new Response("<html>", { status: 504 }))
    const failed = (await ask()) as { err: unknown }
    expect([messageOf(failed.err), statusOf(failed.err)]).toEqual(["Something went wrong. Try again.", undefined])
  })

  it.each([
    ["a list of what was wrong", { fieldErrors: { title: ["Required"] } }],
    ["nothing", ""],
  ])("a refusal that gives %s instead of words says the usual sentence", async (_what, error) => {
    answers(() => Response.json({ error }, { status: 400 }))
    const { err } = (await ask()) as { err: unknown }
    expect([messageOf(err), statusOf(err)]).toEqual(["Something went wrong. Try again.", 400])
  })
})
