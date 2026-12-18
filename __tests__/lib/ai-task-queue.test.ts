// @vitest-environment node
import { describe, it, expect, vi, beforeEach } from "vitest"

const enqueue = vi.fn()
const taskQueue = vi.fn((_name: string) => ({ enqueue }))
vi.mock("firebase-admin/functions", () => ({ getFunctions: () => ({ taskQueue }) }))
vi.mock("@/lib/firebase-admin", () => ({ getAdminApp: vi.fn() }))

import { enqueueGenerationTask, enqueueStudyFileTask, enqueueStudyGenerateTask } from "@/lib/ai-task-queue"

beforeEach(() => {
  vi.clearAllMocks()
  delete process.env.FIREBASE_GENERATION_TASK_URI_BASE
})

describe("ai-task-queue", () => {
  it("generation: unchanged payload and the 1800s deadline", async () => {
    await enqueueGenerationTask("programGenerationTask", "job-1")
    expect(taskQueue).toHaveBeenCalledWith("programGenerationTask")
    expect(enqueue).toHaveBeenCalledWith({ jobId: "job-1" }, { dispatchDeadlineSeconds: 1800 })
  })

  it("study: the studyProcessFileTask queue, business and file, the same deadline, and the uri base", async () => {
    process.env.FIREBASE_GENERATION_TASK_URI_BASE = "https://us-central1-x.cloudfunctions.net/"
    await enqueueStudyFileTask("biz", "file")
    expect(taskQueue).toHaveBeenCalledWith("studyProcessFileTask")
    expect(enqueue).toHaveBeenCalledWith(
      { businessId: "biz", fileId: "file" },
      { dispatchDeadlineSeconds: 1800, uri: "https://us-central1-x.cloudfunctions.net/studyProcessFileTask" },
    )
  })

  it("study write-up: its own queue, with the run's key and the same deadline", async () => {
    await enqueueStudyGenerateTask("biz", "out", "run")
    expect(taskQueue).toHaveBeenCalledWith("studyGenerateTask")
    expect(enqueue).toHaveBeenCalledWith(
      { businessId: "biz", outputId: "out", runToken: "run" },
      { dispatchDeadlineSeconds: 1800 },
    )
  })

  it("throws when the enqueue fails", async () => {
    enqueue.mockRejectedValueOnce(new Error("no queue"))
    await expect(enqueueStudyFileTask("biz", "file")).rejects.toThrow("no queue")
  })
})
