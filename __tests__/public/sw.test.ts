// @vitest-environment node
/**
 * Service-worker caching strategy.
 *
 * `public/sw.js` is plain JS served straight to the browser — no import graph,
 * so nothing else in the suite can reach it. It is loaded here into a fake
 * ServiceWorkerGlobalScope and driven with synthetic events.
 *
 * What this pins: a client's session balance must never be answered from a
 * cache. The API strategy used to be stale-while-revalidate, so every visit to
 * the check-in link rendered the PREVIOUS visit's number — a real client saw
 * "5 sessions left" on a pack that held 3, and only the check-in POST (which
 * the cache never touched) showed the true figure.
 */
import { describe, it, expect, vi } from "vitest"
import { readFileSync } from "node:fs"
import path from "node:path"

type SwEvent = { request: Request; respondWith: (p: Promise<Response> | Response) => void }
type Listener = (event: SwEvent | { waitUntil: (p: Promise<unknown>) => void }) => void

const ORIGIN = "https://app.test"

function loadSw(opts: {
  cached?: Record<string, unknown>
  // Entries already in djp-static-v1 (the cache `opts.cached` does not go to).
  cachedStatic?: Record<string, unknown>
  network?: () => Promise<Response>
  cacheNames?: string[]
}) {
  const listeners = new Map<string, Listener[]>()
  // One store per cache name, so a test can tell which cache an entry is in. `cacheStore` is djp-pages-v1.
  const stores = new Map<string, Map<string, Response>>()
  const storeOf = (name: string) => stores.get(name) ?? stores.set(name, new Map()).get(name)!
  const cacheStore = storeOf("djp-pages-v1")
  const staticStore = storeOf("djp-static-v1")
  const deleted: string[] = []
  const putCalls: string[] = []

  for (const [url, body] of Object.entries(opts.cached ?? {})) {
    cacheStore.set(url, new Response(JSON.stringify(body), { status: 200 }))
  }

  for (const [url, body] of Object.entries(opts.cachedStatic ?? {})) {
    staticStore.set(url, new Response(JSON.stringify(body), { status: 200 }))
  }

  const keyOf = (req: Request | string) => (typeof req === "string" ? req : req.url)

  const caches = {
    match: async (req: Request | string) => {
      for (const store of stores.values()) if (store.has(keyOf(req))) return store.get(keyOf(req))
      return undefined
    },
    open: async (name: string) => ({
      put: async (req: Request | string, res: Response) => {
        putCalls.push(keyOf(req))
        storeOf(name).set(keyOf(req), res)
      },
      add: async () => {},
      keys: async () => [...storeOf(name).keys()].map((url) => new Request(url)),
      delete: async (req: Request | string) => storeOf(name).delete(keyOf(req)),
    }),
    keys: async () => opts.cacheNames ?? [],
    delete: async (name: string) => {
      deleted.push(name)
      return true
    },
  }

  let skipWaitingCalls = 0
  const self = {
    addEventListener: (type: string, fn: Listener) => {
      listeners.set(type, [...(listeners.get(type) ?? []), fn])
    },
    location: { origin: ORIGIN },
    clients: { claim: async () => {} },
    skipWaiting: async () => {
      skipWaitingCalls += 1
    },
  }

  const impl: (req: Request) => Promise<Response> =
    opts.network ?? (async () => new Response(JSON.stringify({ remaining: 3 }), { status: 200 }))
  const networkFetch = vi.fn(impl)

  const src = readFileSync(path.join(process.cwd(), "public", "sw.js"), "utf8")
  new Function("self", "caches", "fetch", "console", src)(self, caches, networkFetch, {
    log: () => {},
    warn: () => {},
  })

  /**
   * Drive one request (a GET unless said otherwise) the way a browser would: hand it to the worker's fetch
   * listener, and if the worker declines to answer (no respondWith), fall
   * through to the network exactly as the browser does.
   */
  const get = async (url: string, headers: HeadersInit = {}, method = "GET") => {
    const request = new Request(url, { headers, method })
    let answer: Promise<Response> | Response | undefined
    const event: SwEvent = { request, respondWith: (p) => (answer = p) }
    for (const fn of listeners.get("fetch") ?? []) fn(event)
    const handledBySw = answer !== undefined
    const response = await (answer ?? networkFetch(request))
    return { handledBySw, response, body: await response.clone().json() }
  }

  const install = async () => {
    const waits: Promise<unknown>[] = []
    for (const fn of listeners.get("install") ?? []) fn({ waitUntil: (p) => waits.push(p) })
    await Promise.all(waits)
    return skipWaitingCalls
  }

  const activate = async () => {
    const waits: Promise<unknown>[] = []
    for (const fn of listeners.get("activate") ?? []) fn({ waitUntil: (p) => waits.push(p) })
    await Promise.all(waits)
    return deleted
  }

  return { get, install, activate, networkFetch, putCalls, cacheStore, staticStore }
}

const BALANCE = `${ORIGIN}/api/checkin/personal?token=tok`
const OTHER_API = `${ORIGIN}/api/client/workouts`
const ADMIN_API = `${ORIGIN}/api/admin/study/courses`

describe("service worker — API caching", () => {
  it("serves the LIVE balance, never the copy cached on the previous visit", async () => {
    const sw = loadSw({
      cached: { [BALANCE]: { firstName: "Sandeep", remaining: 5 } },
      network: async () => new Response(JSON.stringify({ firstName: "Sandeep", remaining: 3 }), { status: 200 }),
    })

    const { body } = await sw.get(BALANCE)

    // 5 is what the pack held at the last visit; 3 is what it holds now.
    expect(body.remaining).toBe(3)
    expect(sw.networkFetch).toHaveBeenCalled()
  })

  it("does not fall back to a cached balance when the network is down", async () => {
    const sw = loadSw({
      cached: { [BALANCE]: { firstName: "Sandeep", remaining: 5 } },
      network: async () => {
        throw new Error("offline")
      },
    })

    // Offline, the page must fail visibly rather than render a stale number the
    // client would act on — the check-in POST could not have gone through anyway.
    await expect(sw.get(BALANCE)).rejects.toThrow(/offline/)
  })

  it("never writes a balance into the cache at all", async () => {
    const sw = loadSw({ network: async () => new Response(JSON.stringify({ remaining: 3 }), { status: 200 }) })
    await sw.get(BALANCE)
    expect(sw.putCalls).toEqual([])
  })

  // An admin list offline would look current, and admin data would stay in the browser's storage.
  it("answers admin reads from the network only, stores none, and has no copy to give offline", async () => {
    const online = loadSw({
      cached: { [ADMIN_API]: { courses: ["old"] } },
      network: async () => new Response(JSON.stringify({ courses: ["new"] }), { status: 200 }),
    })
    expect((await online.get(ADMIN_API)).body.courses).toEqual(["new"])
    expect(online.putCalls).toEqual([])

    const offline = loadSw({
      cached: { [ADMIN_API]: { courses: ["old"] } },
      network: async () => {
        throw new Error("offline")
      },
    })
    await expect(offline.get(ADMIN_API)).rejects.toThrow(/offline/)
  })

  it("answers other API reads from the network first, refreshing the cache", async () => {
    const sw = loadSw({
      cached: { [OTHER_API]: { items: ["stale"] } },
      network: async () => new Response(JSON.stringify({ items: ["fresh"] }), { status: 200 }),
    })

    const { body } = await sw.get(OTHER_API)

    expect(body.items).toEqual(["fresh"])
    expect(sw.putCalls).toEqual([OTHER_API])
  })

  it("still falls back to the cache for other API reads when offline", async () => {
    const sw = loadSw({
      cached: { [OTHER_API]: { items: ["stale"] } },
      network: async () => {
        throw new Error("offline")
      },
    })

    const { body } = await sw.get(OTHER_API)

    expect(body.items).toEqual(["stale"])
  })
})

describe("service worker — Study pictures", () => {
  // The route answers a redirect to Storage. For an <img> the worker's fetch follows it and gets an opaque answer
  // (status 0); for the address opened on its own it gets the redirect itself, also status 0.
  const PICTURE = `${ORIGIN}/api/admin/study/passages/p1/picture`

  it.each(["opaque", "opaqueredirect"])("hands on the %s answer as it came, and stores nothing", async (type) => {
    const answer = { type, status: 0, clone: () => ({ json: async () => null }) } as unknown as Response
    const sw = loadSw({ network: async () => answer })
    const { response } = await sw.get(PICTURE)
    expect(response).toBe(answer)
    expect(sw.networkFetch).toHaveBeenCalledTimes(1)
    expect(sw.networkFetch.mock.calls[0][0].url).toBe(PICTURE)
    expect(sw.putCalls).toEqual([])
  })
})

describe("service worker — is the server there?", () => {
  // serverAnswers in components/admin/study/study-api.ts. An answer out of the cache would say yes without a connection.
  it("leaves the OPTIONS request to the network, also with an answer for that address in the cache", async () => {
    const sw = loadSw({
      cached: { [OTHER_API]: {} },
      network: async () => {
        throw new Error("offline")
      },
    })
    await expect(sw.get(OTHER_API, {}, "OPTIONS")).rejects.toThrow(/offline/)
  })
})

describe("service worker — install", () => {
  it("takes over from the previous worker instead of waiting for its tabs to close", async () => {
    // Nothing in the app sends SKIP_WAITING, so without this a corrected worker
    // sits in "waiting" and the old one keeps answering — on exactly the phones
    // that never close a tab, which is the population a caching fix is for.
    const sw = loadSw({})

    expect(await sw.install()).toBe(1)
  })
})

describe("service worker — activate", () => {
  // v2 was written stale-while-revalidate; v3 holds admin answers, which are no longer stored.
  it("evicts the old API caches", async () => {
    const sw = loadSw({ cacheNames: ["djp-api-v2", "djp-api-v3", "djp-api-v4", "djp-static-v1"] })

    const deleted = await sw.activate()

    expect(deleted).toEqual(["djp-api-v2", "djp-api-v3"])
  })
})

describe("service worker — pages", () => {
  const page = (sw: ReturnType<typeof loadSw>, url: string) => sw.get(url, { accept: "text/html" })
  const ADMIN = [`${ORIGIN}/admin`, `${ORIGIN}/admin/study/courses/c1`]
  const CLIENT = `${ORIGIN}/client/dashboard`

  // A copy would keep private admin data in the browser's storage on whatever computer was used.
  it("leaves an admin page to the browser and stores none; a client page is still stored", async () => {
    const sw = loadSw({})
    for (const url of ADMIN) expect((await page(sw, url)).handledBySw).toBe(false)
    expect(sw.networkFetch).toHaveBeenCalledTimes(2)
    expect(sw.putCalls).toEqual([])
    await page(sw, CLIENT)
    expect(sw.putCalls).toEqual([CLIENT])
  })

  // The `_rsc` request Next sends to move between pages inside the app: no HTML accept, so not a navigation.
  // It used to fall to the catch-all, which stored the page's data in djp-static-v1.
  it("leaves an admin page-data request to the browser and stores none; a client one is still stored", async () => {
    const sw = loadSw({})
    const admin = `${ORIGIN}/admin/study?_rsc=1`
    expect((await sw.get(admin, { rsc: "1" })).handledBySw).toBe(false)
    expect(sw.networkFetch).toHaveBeenCalledTimes(1)
    expect(sw.putCalls).toEqual([])
    const client = `${ORIGIN}/client/workouts?_rsc=1`
    expect((await sw.get(client, { rsc: "1" })).handledBySw).toBe(true)
    await new Promise((r) => setTimeout(r, 0))
    expect(sw.putCalls).toEqual([client])
    expect([...sw.staticStore.keys()]).toEqual([client])
  })

  it("removes admin page data stored in the static cache before, and keeps the rest of it", async () => {
    const admin = `${ORIGIN}/admin/x?_rsc=1`
    const client = `${ORIGIN}/client/workouts?_rsc=1`
    const lookalike = `${ORIGIN}/administer?_rsc=1`
    const sw = loadSw({
      cachedStatic: Object.fromEntries([admin, client, lookalike].map((url) => [url, {}])),
      cacheNames: ["djp-static-v1"],
    })
    expect(await sw.activate()).toEqual([])
    expect([...sw.staticStore.keys()]).toEqual([client, lookalike])
  })

  it("removes the admin pages stored before, and keeps the cache and its other pages", async () => {
    const LOOKALIKE = `${ORIGIN}/administer`
    const sw = loadSw({
      cached: Object.fromEntries([...ADMIN, CLIENT, LOOKALIKE].map((url) => [url, {}])),
      cacheNames: ["djp-pages-v1"],
    })
    expect(await sw.activate()).toEqual([])
    expect([...sw.cacheStore.keys()]).toEqual([CLIENT, LOOKALIKE])
  })
})

describe("service worker — sound and video", () => {
  it("leaves a player's range request to the browser, and handles the same address without one", async () => {
    const sw = loadSw({})
    // Not an admin address: those are never handled (isLiveOnlyApi), with a range or without.
    const url = `${ORIGIN}/api/client/videos/v1`
    expect((await sw.get(url, { range: "bytes=0-" })).handledBySw).toBe(false)
    expect((await sw.get(url)).handledBySw).toBe(true)
  })
})
