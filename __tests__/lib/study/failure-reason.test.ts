// @vitest-environment node
import { it, expect } from "vitest"
import { AI_BALANCE_EMPTY, isPaymentRequired } from "@/lib/study/failure-reason"
import { AI_BALANCE_EMPTY as TWIN, studyFailureReason } from "@/functions/src/study/failure-reason"

it("says an empty balance in the words the functions code uses", () => {
  expect(AI_BALANCE_EMPTY).toBe(TWIN)
})

it.each([
  [{ status: 402 }, true],
  [{ statusCode: 402 }, true],
  [new Error("wrapped", { cause: { status: 402 } }), true],
  [{ status: 429 }, false],
  [new Error("402"), false],
  [null, false],
])("agrees with the functions code on %o", (err, empty) => {
  expect(isPaymentRequired(err)).toBe(empty)
  expect(studyFailureReason(err) === TWIN).toBe(empty)
})
