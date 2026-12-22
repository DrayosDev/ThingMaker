/**
 * Finished-job notice. An agent that hands work to helpers often ends its
 * turn with "I'll tell you when they finish" — and it cannot: it is idle until
 * someone writes to it. The host already knows when each job ends, so this
 * module turns that into a notice in the chat (and one OS notification when
 * the whole batch is done), without waking the agent or spending a token.
 *
 * Pure functions only: the store keeps the state and the component shows it.
 */
import type { BackgroundTask, JobView } from "@thingmaker/contracts";
import { t } from "./i18n";
import { isOpen } from "./team";

/** A helper's job, or a command the agent left running in the background. */
export type FinishedJob = { id: string; status: "succeeded" | "failed"; task: string; kind?: "process" };

export type JobNotice = {
  /** Jobs that ended since the agent last spoke, oldest first. */
  finished: FinishedJob[];
  /** Jobs still going when the last one ended. */
  open: number;
  at: number;
};

const RECENT_MS = 30_000;

/** Ended by itself, now: not by the person (cancelled), and not a chat reply between agents. */
export function endedNow(previous: JobView | undefined, job: JobView, now: number): boolean {
  if (job.chat || (job.status !== "succeeded" && job.status !== "failed")) return false;
  if (previous) return isOpen(previous);
  // First seen already ended (the event for its start was missed): only a recent end is news.
  return now - (job.finishedAtUnixMs ?? 0) < RECENT_MS;
}

/** The notice after `job` ended; `jobs` is the orchestrator's list with it included. */
export function withFinished(current: JobNotice | undefined, job: JobView, jobs: JobView[], now: number, processesOpen = 0): JobNotice {
  const status = job.status === "failed" ? "failed" : "succeeded";
  const finished = [...(current?.finished ?? []).filter((entry) => entry.id !== job.id), { id: job.id, status, task: job.task } satisfies FinishedJob];
  return { finished, open: jobs.filter((entry) => isOpen(entry)).length + processesOpen, at: now };
}

/** A background command that ran and now has ended on its own (not stopped by the person). */
export function processEndedNow(previous: BackgroundTask | undefined, task: BackgroundTask): boolean {
  return previous?.state === "running" && (task.state === "completed" || task.state === "failed");
}

/** The notice after a background command ended; `jobsOpen` and `processesOpen` are what is still going. */
export function withFinishedProcess(current: JobNotice | undefined, task: BackgroundTask, open: number, now: number): JobNotice {
  const entry: FinishedJob = { id: task.taskId, status: task.state === "failed" ? "failed" : "succeeded", task: task.description ?? task.command ?? task.taskId, kind: "process" };
  return { finished: [...(current?.finished ?? []).filter((item) => item.id !== entry.id), entry], open, at: now };
}

/** The heading: who finished. */
export function noticeTitle(notice: JobNotice): string {
  const processes = notice.finished.filter((entry) => entry.kind === "process").length;
  const failed = notice.finished.some((entry) => entry.status === "failed");
  if (processes === notice.finished.length) return failed ? t("Background work finished, some failed") : t("Background work finished");
  if (processes === 0) return failed ? t("Helpers finished, some failed") : t("Helpers finished");
  return failed ? t("Work finished, some failed") : t("Work finished");
}

/** One line of what happened, for the chat notice and the OS notification. */
export function noticeSummary(notice: JobNotice): string {
  const failed = notice.finished.filter((entry) => entry.status === "failed").length;
  const done = notice.finished.length - failed;
  const parts: string[] = [];
  if (done > 0) parts.push(done === 1 ? t("1 task finished") : t("{n} tasks finished", { n: done }));
  if (failed > 0) parts.push(failed === 1 ? t("1 task failed") : t("{n} tasks failed", { n: failed }));
  if (notice.open > 0) parts.push(notice.open === 1 ? t("1 still running") : t("{n} still running", { n: notice.open }));
  return parts.join(" · ");
}

/** What the person can send to resume the agent, written for it. */
export function continuePrompt(notice: JobNotice): string {
  const ids = notice.finished.map((entry) => entry.id).join(", ");
  return notice.open > 0
    ? t("These tasks have finished: {ids}. Read their results and continue; the rest are still running.", { ids })
    : t("All tasks have finished ({ids}). Read their results and continue.", { ids });
}
