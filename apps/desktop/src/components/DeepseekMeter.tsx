/**
 * DeepSeek's money in the sidebar footer, in the shape of the usage meters of
 * the other providers: how much of what the account held is left. It draws
 * nothing until an API key is saved, and asks for the balance now and then
 * (never more often than every few minutes, and only while the app is visible).
 */
import { useEffect, useState } from "react";
import { PROVIDER_LABELS } from "@thingmaker/contracts";
import { money, type DeepseekMoney } from "../deepseek";
import { t } from "../i18n";
import { api } from "../ipc";
import { IS_REMOTE } from "../remote/mode";
import { ProviderLogo } from "./ProviderLogo";

const EVERY_MS = 10 * 60_000;

export function DeepseekMeter() {
  const [balance, setBalance] = useState<DeepseekMoney | null>(null);
  useEffect(() => {
    if (IS_REMOTE) return;
    let live = true;
    const read = async () => {
      if (document.visibilityState === "hidden") return;
      try {
        const status = await api.deepseekKeyStatus();
        const next = status.stored ? await api.deepseekBalance() : null;
        if (live) setBalance(next);
      } catch {
        // A reading that cannot be taken leaves the last one in place.
      }
    };
    void read();
    const timer = window.setInterval(() => void read(), EVERY_MS);
    window.addEventListener("focus", read);
    return () => {
      live = false;
      window.clearInterval(timer);
      window.removeEventListener("focus", read);
    };
  }, []);
  if (!balance) return null;
  const left = Math.max(0, 100 - Math.round(balance.usedFraction * 100));
  const title = t("{provider}: {left} left of {held}; {spent} spent", { provider: PROVIDER_LABELS.deepseek, left: money(balance.total, balance.currency), held: money(balance.held, balance.currency), spent: money(balance.spent, balance.currency) });
  return (
    <div className="sidebar-meter-row" title={title}>
      <span className="sidebar-meter-name"><ProviderLogo provider="deepseek" size={16} /></span>
      <span className="provider-meter">
        <span className="provider-meter-bar">
          <span className={left < 25 ? "low" : ""} style={{ width: `${left}%` }} />
        </span>
        <b>{money(balance.total, balance.currency)}</b>
      </span>
      <span />
    </div>
  );
}
