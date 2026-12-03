import { useState } from "react";
import { useLocation } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { sendProblemReport } from "../api/dailyClient";

/** "Report a problem": one free-text box on every page. The report keeps the page it was sent from. */
export function ReportProblem() {
  const { t } = useTranslation("common");
  const location = useLocation();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [state, setState] = useState<"idle" | "sending" | "sent" | "failed">("idle");

  async function send() {
    setState("sending");
    try {
      await sendProblemReport(text, location.pathname);
      setText("");
      setState("sent");
    } catch {
      setState("failed");
    }
  }

  return (
    <details className="report-problem" open={open} onToggle={(event) => { setOpen(event.currentTarget.open); if (!event.currentTarget.open) setState("idle"); }}>
      <summary className="nav-link" data-testid="report-problem">{t("reportProblem.cta")}</summary>
      <div className="report-problem-panel card">
        {state === "sent" ? (
          <p aria-live="polite">{t("reportProblem.thanks")}</p>
        ) : (
          <>
            <label className="field">
              <span>{t("reportProblem.label")}</span>
              <textarea className="input" rows={4} maxLength={1000} value={text} onChange={(event) => setText(event.target.value)} placeholder={t("reportProblem.placeholder")} />
            </label>
            <div className="btn-row">
              <button type="button" className="btn primary" disabled={!text.trim() || state === "sending"} onClick={() => void send()}>
                {state === "sending" ? t("reportProblem.sending") : t("reportProblem.send")}
              </button>
            </div>
            {state === "failed" && <p className="error small" aria-live="polite">{t("reportProblem.failed")}</p>}
          </>
        )}
      </div>
    </details>
  );
}
