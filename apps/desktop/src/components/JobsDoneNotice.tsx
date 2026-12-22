import { useEffect } from "react";
import { t } from "../i18n";
import { continuePrompt, noticeSummary, noticeTitle } from "../jobNotice";
import { useStore } from "../store";

/**
 * Shown above the prompt box when helpers finished while the agent was idle
 * (it may have said "I'll let you know" and cannot). Nothing is sent on its
 * own: Continue writes one short message, and only when pressed.
 */
export function JobsDoneNotice({ sessionId }: { sessionId: string }) {
  const notice = useStore((s) => s.jobNotices[sessionId]);
  const awake = useStore((s) => {
    const foreground = s.sessions[sessionId]?.projection.foreground;
    return foreground === "running" || foreground === "awaiting_user" || foreground === "cancelling";
  });
  const dismiss = useStore((s) => s.dismissJobNotice);
  const setDraft = useStore((s) => s.setDraft);
  const send = useStore((s) => s.send);
  // The agent is already reading its results, so there is nothing to announce.
  useEffect(() => {
    if (awake) dismiss(sessionId);
  }, [awake, dismiss, sessionId]);
  if (!notice || awake) return null;
  const resume = () => {
    setDraft(sessionId, continuePrompt(notice));
    dismiss(sessionId);
    void send(sessionId);
  };
  return (
    <section aria-label={t("Finished work")} className="banner jobs-done-notice" role="status">
      <button aria-label={t("Close")} className="icon-button icon-button-xs continuity-notice-close" onClick={() => dismiss(sessionId)} title={t("Hide this notice")} type="button">×</button>
      <strong>{noticeTitle(notice)}</strong>
      <p className="small">{noticeSummary(notice)}</p>
      <ul className="small muted">
        {notice.finished.slice(-4).map((entry) => (
          <li key={entry.id}>{entry.id} · {entry.status === "failed" ? t("failed") : t("done")} · {entry.task.length > 80 ? `${entry.task.slice(0, 80)}…` : entry.task}</li>
        ))}
      </ul>
      <button className="button button-small" onClick={resume} type="button">{t("Continue")}</button>
    </section>
  );
}
