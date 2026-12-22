import { describe, expect, it } from "vitest";
import type { JobView } from "@thingmaker/contracts";
import { continuePrompt, endedNow, noticeSummary, withFinished } from "./jobNotice";

const job = (id: string, extra: Partial<JobView> = {}): JobView => ({
  id, orchestrator: "o", worker: "w", provider: "codex", task: "audit the data layer", status: "running", toolCalls: 0, attempts: 0, startedAtUnixMs: 1, ...extra,
});

describe("finished-job notice", () => {
  it("counts a job that went from open to succeeded or failed, and nothing else", () => {
    const running = job("job-1");
    expect(endedNow(running, job("job-1", { status: "succeeded" }), 100)).toBe(true);
    expect(endedNow(running, job("job-1", { status: "failed" }), 100)).toBe(true);
    expect(endedNow(running, job("job-1", { status: "cancelled" }), 100)).toBe(false);
    expect(endedNow(running, job("job-1", { status: "waiting" }), 100)).toBe(false);
    expect(endedNow(job("job-1", { status: "succeeded" }), job("job-1", { status: "succeeded" }), 100)).toBe(false);
    expect(endedNow(running, job("job-1", { status: "succeeded", chat: true }), 100)).toBe(false);
  });

  it("takes a job first seen already ended only when it ended just now", () => {
    expect(endedNow(undefined, job("j", { status: "succeeded", finishedAtUnixMs: 90_000 }), 100_000)).toBe(true);
    expect(endedNow(undefined, job("j", { status: "succeeded", finishedAtUnixMs: 1_000 }), 100_000)).toBe(false);
  });

  it("collects a batch and says how many are still going", () => {
    const first = job("job-78", { status: "succeeded" });
    const second = job("job-79");
    let notice = withFinished(undefined, first, [first, second], 10);
    expect(notice.open).toBe(1);
    expect(noticeSummary(notice)).toBe("1 task finished · 1 still running");
    const done = job("job-79", { status: "failed" });
    notice = withFinished(notice, done, [first, done], 20);
    expect(notice.open).toBe(0);
    expect(notice.finished.map((entry) => entry.id)).toEqual(["job-78", "job-79"]);
    expect(noticeSummary(notice)).toBe("1 task finished · 1 task failed");
    expect(continuePrompt(notice)).toContain("job-78, job-79");
    // The same job ending twice is listed once.
    expect(withFinished(notice, done, [first, done], 30).finished).toHaveLength(2);
  });
});

describe("finished background command", () => {
  const task = (state: "running" | "completed" | "failed" | "stopped") => ({ taskId: "b1", toolCallId: "t", description: "dev server tests", canStop: true, state, startedAtUnixMs: 1 }) as never;
  it("is news only when it ran and ended by itself", async () => {
    const { processEndedNow, withFinishedProcess, noticeTitle } = await import("./jobNotice");
    expect(processEndedNow(task("running"), task("completed"))).toBe(true);
    expect(processEndedNow(task("running"), task("failed"))).toBe(true);
    expect(processEndedNow(task("running"), task("stopped"))).toBe(false);
    expect(processEndedNow(undefined, task("completed"))).toBe(false);
    expect(processEndedNow(task("completed"), task("completed"))).toBe(false);
    const notice = withFinishedProcess(undefined, task("failed"), 0, 5);
    expect(notice.finished[0]).toMatchObject({ id: "b1", status: "failed", kind: "process", task: "dev server tests" });
    expect(noticeTitle(notice)).toBe("Background work finished, some failed");
    const mixed = withFinished(notice, job("job-1", { status: "succeeded" }), [], 6);
    expect(noticeTitle(mixed)).toBe("Work finished, some failed");
  });
});
