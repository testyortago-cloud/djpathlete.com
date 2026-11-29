// @vitest-environment node
//
// Performance Assessments read and wrote every client's data for any staff
// member holding `form_reviews` until 2026-11-29, when the owner ruled "scope
// both to assigned clients". The real canViewClient / resolveClientScope run
// here; only the assignment lookup and the assessment DAL are mocked.
import { beforeEach, describe, expect, it, vi } from "vitest"

const CLIENT_A = "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa" // assigned to COACH
const CLIENT_B = "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb" // assigned to nobody here

const session = vi.hoisted(() => ({ current: null as unknown }))
const ROWS = vi.hoisted(
  () =>
    ({
      "asm-a": { id: "asm-a", client_user_id: "aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa", title: "A", is_template: false },
      "asm-b": { id: "asm-b", client_user_id: "bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb", title: "B", is_template: false },
      tpl: { id: "tpl", client_user_id: null, title: "Template", is_template: true },
    }) as Record<string, { id: string; client_user_id: string | null; title: string; is_template: boolean }>,
)

vi.mock("@/lib/auth", () => ({ auth: vi.fn(async () => session.current) }))
vi.mock("@/lib/permissions/guard", () => ({ canAccessAdminPath: vi.fn(async () => true) }))
vi.mock("@/lib/db/team-members", () => ({
  listAssignedClientIds: vi.fn(async () => ["aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"]),
}))
vi.mock("@/lib/db/notifications", () => ({ createNotification: vi.fn(async () => undefined) }))
vi.mock("@/lib/db/users", () => ({
  getUserById: vi.fn(async (id: string) => ({ id, email: `${id}@example.com`, first_name: "C" })),
}))
vi.mock("@/lib/email", () => ({
  sendPerformanceAssessmentSharedEmail: vi.fn(async () => undefined),
  sendPerformanceAssessmentReplyEmail: vi.fn(async () => undefined),
}))
vi.mock("@/lib/db/performance-assessments", () => ({
  getAllPerformanceAssessments: vi.fn(async () => []),
  createPerformanceAssessment: vi.fn(async (a: Record<string, unknown>) => ({ id: "new", ...a })),
  createAssessmentExercises: vi.fn(async () => []),
  createAssessmentFromTemplate: vi.fn(async () => ({ id: "copy" })),
  getPerformanceAssessmentById: vi.fn(async (id: string) => {
    if (!ROWS[id]) throw new Error("not found")
    return ROWS[id]
  }),
  getAssessmentExercises: vi.fn(async (id: string) => [
    { id: `${id}-ex1`, order_index: 0, custom_name: null, exercises: { name: "Squat" } },
  ]),
  updatePerformanceAssessment: vi.fn(async (id: string) => ({ id })),
  addAssessmentExercise: vi.fn(async () => ({ id: "ex-new" })),
  deletePerformanceAssessment: vi.fn(async () => undefined),
  updateAssessmentExercise: vi.fn(async (id: string) => ({ id })),
  deleteAssessmentExercise: vi.fn(async () => undefined),
  getAssessmentMessages: vi.fn(async () => []),
  createAssessmentMessage: vi.fn(async () => ({ id: "msg" })),
}))

import * as listRoute from "@/app/api/admin/performance-assessments/route"
import * as assignRoute from "@/app/api/admin/performance-assessments/[id]/assign/route"
import * as idRoute from "@/app/api/admin/performance-assessments/[id]/route"
import * as exerciseRoute from "@/app/api/admin/performance-assessments/[id]/exercises/[exerciseId]/route"
import * as messagesRoute from "@/app/api/admin/performance-assessments/[id]/exercises/[exerciseId]/messages/route"
import * as dal from "@/lib/db/performance-assessments"

const OWNER = { id: "owner", role: "admin", permissions: {} }
const COACH = { id: "coach", role: "staff", permissions: { clients: true, form_reviews: true } }
// Holds the Assessments area but no client access: sees templates, no client.
const REVIEWER = { id: "reviewer", role: "staff", permissions: { form_reviews: true } }

type Handler = (req: Request, ctx: { params: Promise<Record<string, string>> }) => Promise<Response>
const call = (handler: unknown, params: Record<string, string>, body?: object, method = "POST") =>
  (handler as Handler)(
    new Request("http://localhost/api/admin/performance-assessments", {
      method,
      body: body ? JSON.stringify(body) : undefined,
    }),
    { params: Promise.resolve(params) },
  )
const as = (user: object) => {
  session.current = { user }
}

const EXERCISES = [{ exercise_id: null, custom_name: "Broad jump" }]

beforeEach(() => vi.clearAllMocks())

describe("GET /api/admin/performance-assessments", () => {
  it("asks the DAL for the coach's assigned clients only", async () => {
    as(COACH)
    expect((await call(listRoute.GET, {}, undefined, "GET")).status).toBe(200)
    expect(dal.getAllPerformanceAssessments).toHaveBeenCalledWith({ mode: "assigned", clientIds: [CLIENT_A] })
  })

  it("asks for everyone for the owner", async () => {
    as(OWNER)
    await call(listRoute.GET, {}, undefined, "GET")
    expect(dal.getAllPerformanceAssessments).toHaveBeenCalledWith({ mode: "all" })
  })
})

describe("POST /api/admin/performance-assessments", () => {
  const body = (extra: object) => ({ title: "Speed test", exercises: EXERCISES, ...extra })

  it("creates one for an assigned client", async () => {
    as(COACH)
    expect((await call(listRoute.POST, {}, body({ client_user_id: CLIENT_A }))).status).toBe(201)
  })

  it("refuses a client not assigned to the coach, and writes nothing", async () => {
    as(COACH)
    expect((await call(listRoute.POST, {}, body({ client_user_id: CLIENT_B }))).status).toBe(403)
    expect(dal.createPerformanceAssessment).not.toHaveBeenCalled()
    expect(dal.createAssessmentExercises).not.toHaveBeenCalled()
  })

  it("is unchanged for the owner", async () => {
    as(OWNER)
    expect((await call(listRoute.POST, {}, body({ client_user_id: CLIENT_B }))).status).toBe(201)
  })

  it("lets any form_reviews holder save a reusable template, even with no client access", async () => {
    as(REVIEWER)
    expect((await call(listRoute.POST, {}, body({ is_template: true }))).status).toBe(201)
    expect(dal.createPerformanceAssessment).toHaveBeenCalledWith(expect.objectContaining({ client_user_id: null }))
  })

  it("refuses that same teammate a client assessment: no client access means no clients", async () => {
    as(REVIEWER)
    expect((await call(listRoute.POST, {}, body({ client_user_id: CLIENT_A }))).status).toBe(403)
  })
})

describe("POST /api/admin/performance-assessments/[id]/assign", () => {
  it("assigns a template to assigned clients", async () => {
    as(COACH)
    expect((await call(assignRoute.POST, { id: "tpl" }, { client_user_ids: [CLIENT_A] })).status).toBe(201)
    expect(dal.createAssessmentFromTemplate).toHaveBeenCalledWith("tpl", CLIENT_A, "coach")
  })

  it("rejects the WHOLE request when one id is out of scope — never the allowed subset", async () => {
    as(COACH)
    const res = await call(assignRoute.POST, { id: "tpl" }, { client_user_ids: [CLIENT_A, CLIENT_B] })
    expect(res.status).toBe(403)
    expect(dal.createAssessmentFromTemplate).not.toHaveBeenCalled()
  })

  it("is unchanged for the owner", async () => {
    as(OWNER)
    expect((await call(assignRoute.POST, { id: "tpl" }, { client_user_ids: [CLIENT_B] })).status).toBe(201)
  })
})

describe("/api/admin/performance-assessments/[id]", () => {
  it("lets the coach read and edit an assigned client's assessment", async () => {
    as(COACH)
    expect((await call(idRoute.GET, { id: "asm-a" }, undefined, "GET")).status).toBe(200)
    expect((await call(idRoute.PATCH, { id: "asm-a" }, { title: "New" }, "PATCH")).status).toBe(200)
  })

  it("refuses every verb on another client's assessment, and writes nothing", async () => {
    as(COACH)
    expect((await call(idRoute.GET, { id: "asm-b" }, undefined, "GET")).status).toBe(403)
    expect((await call(idRoute.PATCH, { id: "asm-b" }, { title: "New" }, "PATCH")).status).toBe(403)
    expect((await call(idRoute.POST, { id: "asm-b" }, { exercise_id: null, custom_name: "X" })).status).toBe(403)
    expect((await call(idRoute.DELETE, { id: "asm-b" }, undefined, "DELETE")).status).toBe(403)
    expect(dal.updatePerformanceAssessment).not.toHaveBeenCalled()
    expect(dal.addAssessmentExercise).not.toHaveBeenCalled()
    expect(dal.deletePerformanceAssessment).not.toHaveBeenCalled()
  })

  it("refuses an id that does not exist rather than erroring", async () => {
    as(COACH)
    expect((await call(idRoute.PATCH, { id: "nope" }, { title: "New" }, "PATCH")).status).toBe(403)
  })

  it("leaves templates open to any form_reviews holder", async () => {
    as(REVIEWER)
    expect((await call(idRoute.PATCH, { id: "tpl" }, { title: "New" }, "PATCH")).status).toBe(200)
  })

  it("is unchanged for the owner", async () => {
    as(OWNER)
    expect((await call(idRoute.PATCH, { id: "asm-b" }, { title: "New" }, "PATCH")).status).toBe(200)
    expect((await call(idRoute.DELETE, { id: "asm-b" }, undefined, "DELETE")).status).toBe(200)
  })
})

describe("/api/admin/performance-assessments/[id]/exercises/[exerciseId]", () => {
  const patch = { admin_notes: "Knees in" }

  it("lets the coach edit an exercise on an assigned client's assessment", async () => {
    as(COACH)
    const res = await call(exerciseRoute.PATCH, { id: "asm-a", exerciseId: "asm-a-ex1" }, patch, "PATCH")
    expect(res.status).toBe(200)
  })

  it("refuses an exercise on another client's assessment", async () => {
    as(COACH)
    expect((await call(exerciseRoute.PATCH, { id: "asm-b", exerciseId: "asm-b-ex1" }, patch, "PATCH")).status).toBe(403)
    expect(
      (await call(exerciseRoute.DELETE, { id: "asm-b", exerciseId: "asm-b-ex1" }, undefined, "DELETE")).status,
    ).toBe(403)
    expect(dal.updateAssessmentExercise).not.toHaveBeenCalled()
    expect(dal.deleteAssessmentExercise).not.toHaveBeenCalled()
  })

  it("refuses another client's exercise smuggled under an assigned assessment's id", async () => {
    as(COACH)
    expect((await call(exerciseRoute.PATCH, { id: "asm-a", exerciseId: "asm-b-ex1" }, patch, "PATCH")).status).toBe(403)
    expect(dal.updateAssessmentExercise).not.toHaveBeenCalled()
  })

  it("is unchanged for the owner", async () => {
    as(OWNER)
    expect((await call(exerciseRoute.PATCH, { id: "asm-b", exerciseId: "asm-b-ex1" }, patch, "PATCH")).status).toBe(200)
  })
})

describe("/api/admin/performance-assessments/[id]/exercises/[exerciseId]/messages", () => {
  const msg = { message: "Nice depth" }

  it("lets the coach read and reply on an assigned client's exercise", async () => {
    as(COACH)
    const params = { id: "asm-a", exerciseId: "asm-a-ex1" }
    expect((await call(messagesRoute.GET, params, undefined, "GET")).status).toBe(200)
    expect((await call(messagesRoute.POST, params, msg)).status).toBe(201)
  })

  it("refuses reading or replying on another client's exercise, and sends nothing", async () => {
    as(COACH)
    const params = { id: "asm-b", exerciseId: "asm-b-ex1" }
    expect((await call(messagesRoute.GET, params, undefined, "GET")).status).toBe(403)
    expect((await call(messagesRoute.POST, params, msg)).status).toBe(403)
    expect(dal.getAssessmentMessages).not.toHaveBeenCalled()
    expect(dal.createAssessmentMessage).not.toHaveBeenCalled()
  })

  it("refuses another client's exercise smuggled under an assigned assessment's id", async () => {
    as(COACH)
    const params = { id: "asm-a", exerciseId: "asm-b-ex1" }
    expect((await call(messagesRoute.GET, params, undefined, "GET")).status).toBe(403)
    expect((await call(messagesRoute.POST, params, msg)).status).toBe(403)
    expect(dal.createAssessmentMessage).not.toHaveBeenCalled()
  })

  it("is unchanged for the owner", async () => {
    as(OWNER)
    expect((await call(messagesRoute.POST, { id: "asm-b", exerciseId: "asm-b-ex1" }, msg)).status).toBe(201)
  })
})
