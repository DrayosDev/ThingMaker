/**
 * DeepSeek in the Providers panel: the API key it signs in with (kept in the
 * computer's keychain, never shown again), and the money left on the account.
 * Kept to itself so the rest of the panel does not know DeepSeek exists.
 */
import { useCallback, useEffect, useState } from "react";
import type { ProviderInfo } from "@thingmaker/contracts";
import { cleanKey, money, type DeepseekKey, type DeepseekMoney } from "../deepseek";
import { t } from "../i18n";
import { api } from "../ipc";
import { IS_REMOTE } from "../remote/mode";
import { useStore } from "../store";
import { ProviderLogo } from "./ProviderLogo";

function message(error: unknown): string {
  const text = String((error as { message?: string })?.message ?? error);
  // The backend answers in English; the ones a person can meet are translated.
  if (text.includes("did not accept")) return t("DeepSeek did not accept this API key.");
  if (text.includes("could not be reached")) return t("DeepSeek could not be reached. Check your connection.");
  return text;
}

export function DeepseekCard({ info }: { info: ProviderInfo }) {
  const loadProviders = useStore((state) => state.loadProviders);
  const loadProviderModels = useStore((state) => state.loadProviderModels);
  const openUrl = useStore((state) => state.openUrl);
  const [key, setKey] = useState<DeepseekKey | null>(null);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [balance, setBalance] = useState<DeepseekMoney | null>(null);

  const refreshBalance = useCallback(async () => {
    try {
      setBalance(await api.deepseekBalance());
      setProblem(null);
    } catch (error) {
      setBalance(null);
      setProblem(message(error));
    }
  }, []);

  useEffect(() => {
    void api.deepseekKeyStatus().then((status) => {
      setKey(status);
      if (status.stored) void refreshBalance();
    }).catch((error: unknown) => setProblem(message(error)));
  }, [refreshBalance]);

  const changed = () => {
    void loadProviders();
    void loadProviderModels("deepseek", true);
  };

  const save = async () => {
    const value = cleanKey(typed);
    if (!value || busy) return;
    setBusy(true);
    setProblem(null);
    try {
      const status = await api.deepseekKeySet(value);
      setKey(status);
      setTyped("");
      changed();
      void refreshBalance();
    } catch (error) {
      setProblem(message(error));
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    const confirmed = await api.confirmDialog({
      title: t("Remove the DeepSeek API key?"),
      message: t("It is deleted from this computer's keychain. DeepSeek sessions stop working until a key is added again."),
      okLabel: t("Remove"),
      cancelLabel: t("Keep it"),
      warning: true,
    });
    if (!confirmed) return;
    try {
      setKey(await api.deepseekKeyClear());
      setBalance(null);
      changed();
    } catch (error) {
      setProblem(message(error));
    }
  };

  const stored = key?.stored ?? info.auth?.loggedIn === true;
  const percent = balance ? Math.round(balance.usedFraction * 100) : 0;
  return (
    <li className="provider-row">
      <div className="provider-row-main">
        <ProviderLogo provider="deepseek" size={38} />
        <div className="provider-who">
          <div className="provider-name-line">
            <strong>{info.label}</strong>
            <span className={`provider-status ${stored ? "ok" : "off"}`}>
              <i />
              {stored ? t("API key saved") : t("No API key")}
            </span>
            <span className="chip small">{t("pay as you go")}</span>
          </div>
          <div className="provider-sub">
            <span>{stored && key?.endsWith ? t("Key ending in {tail} · Claude Code's tools on DeepSeek's models", { tail: key.endsWith }) : t("Claude Code's tools on DeepSeek's models, paid with an API key")}</span>
          </div>
        </div>
      </div>
      <div className="local-foldout-content">
        {IS_REMOTE ? (
          <p className="small muted local-line">{t("Add the API key on the computer.")}</p>
        ) : (
          <>
            <div className="provider-actions">
              <input
                aria-label={t("DeepSeek API key")}
                autoComplete="off"
                disabled={busy}
                onChange={(event) => setTyped(event.target.value)}
                onKeyDown={(event) => event.key === "Enter" && void save()}
                placeholder={stored ? t("Paste a new key to replace it") : t("Paste your DeepSeek API key")}
                spellCheck={false}
                type="password"
                value={typed}
              />
              <button className="button button-primary button-small" disabled={busy || !cleanKey(typed)} onClick={() => void save()} type="button">
                {busy ? t("Checking…") : t("Save key")}
              </button>
              {stored && (
                <button className="button button-small" onClick={() => void remove()} type="button">
                  {t("Remove key")}
                </button>
              )}
              <button className="link small" onClick={() => void openUrl("https://platform.deepseek.com/api_keys")} type="button">
                {t("Get a key")}
              </button>
            </div>
            {key && !key.available && <p className="small local-warn">{t("This system has no keychain to keep the key in, so DeepSeek cannot be used here.")}</p>}
          </>
        )}
        {problem && <p className="small local-warn">{problem}</p>}
        {stored && balance && (
          <div className="local-line">
            <span className="provider-meter" title={t("Money left of what the account held")}>
              <span className="provider-meter-bar">
                <span className={100 - percent < 25 ? "low" : ""} style={{ width: `${100 - percent}%` }} />
              </span>
              <b>{100 - percent}%</b>
            </span>{" "}
            <span className="small muted">
              {t("{left} left of {held} · {spent} spent", { left: money(balance.total, balance.currency), held: money(balance.held, balance.currency), spent: money(balance.spent, balance.currency) })}
              {!balance.available && ` · ${t("DeepSeek says the balance is too low for calls")}`}
            </span>{" "}
            <button className="link small" onClick={() => void refreshBalance()} type="button">
              {t("Refresh")}
            </button>
          </div>
        )}
        <p className="small muted local-line">{t("Whatever the agent reads from your project is sent to DeepSeek's servers as context. The key stays in this computer's keychain and is never shown again.")}</p>
      </div>
    </li>
  );
}
