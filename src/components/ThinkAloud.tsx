import { useEffect, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { coachReviewMoment, type CoachFeedback, type ThoughtRead } from "../api/dailyClient";

export const MAX_THOUGHT = 1500;

// Web Speech API: Chrome, Edge and Safari (prefixed); Firefox has none, so the mic button is hidden there.
type Recognition = {
  lang: string; continuous: boolean; interimResults: boolean;
  onresult: ((e: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
  onend: (() => void) | null; onerror: ((e: { error: string }) => void) | null;
  start(): void; stop(): void;
};
function recognitionCtor(): (new () => Recognition) | null {
  const w = window as unknown as Record<string, unknown>;
  return (w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null) as (new () => Recognition) | null;
}
const SPEECH_LANG: Record<string, string> = { es: "es-419", en: "en-US", de: "de-DE" };
function speechLang(locale: string) {
  const nav = typeof navigator !== "undefined" ? navigator.language : "";
  return nav && nav.toLowerCase().startsWith(locale) ? nav : SPEECH_LANG[locale] ?? "en-US";
}

/** Text box for the player's own analysis, with optional dictation through the browser's speech recognition. */
export function ThinkAloudInput({ value, onChange, onSourceChange, disabled, label, hint, placeholder }: {
  value: string; onChange: (v: string) => void; onSourceChange: (s: "text" | "voice") => void; disabled?: boolean;
  label?: string; hint?: string; placeholder?: string;
}) {
  const { t, i18n } = useTranslation("daily");
  const [listening, setListening] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const rec = useRef<Recognition | null>(null);
  const base = useRef("");
  const supported = typeof window !== "undefined" && Boolean(recognitionCtor());
  useEffect(() => () => rec.current?.stop(), []);

  function start() {
    const Ctor = recognitionCtor(); if (!Ctor) return;
    const r = new Ctor();
    r.lang = speechLang(i18n.language.slice(0, 2)); r.continuous = true; r.interimResults = true;
    base.current = value ? value.trimEnd() + " " : "";
    r.onresult = (e) => {
      let finalText = ""; let interim = "";
      for (let i = 0; i < e.results.length; i++) {
        const res = e.results[i]; if (res.isFinal) finalText += res[0].transcript; else interim += res[0].transcript;
      }
      onChange((base.current + finalText + interim).slice(0, MAX_THOUGHT));
    };
    r.onerror = (e) => { setError(e.error === "not-allowed" || e.error === "service-not-allowed" ? "denied" : "failed"); setListening(false); };
    r.onend = () => setListening(false);
    rec.current = r; setError(null); onSourceChange("voice");
    try { r.start(); setListening(true); } catch { setError("failed"); }
  }
  function stop() { rec.current?.stop(); setListening(false); }

  return <div className="think-aloud" data-testid="think-aloud">
    <label className="daily-prompt" htmlFor="think-aloud-text">{label ?? t("think.ask")}</label>
    <p className="muted small">{hint ?? t("think.hint")}</p>
    <textarea id="think-aloud-text" rows={4} maxLength={MAX_THOUGHT} value={value} disabled={disabled}
      placeholder={placeholder ?? t("think.placeholder")} onChange={(e) => onChange(e.target.value)} data-testid="think-aloud-text" />
    <div className="btn-row">
      {supported && (listening
        ? <button type="button" className="btn" onClick={stop} data-testid="think-aloud-stop">⏹ {t("think.stop")}</button>
        : <button type="button" className="btn ghost" onClick={start} disabled={disabled} data-testid="think-aloud-mic">🎙 {t("think.dictate")}</button>)}
      <span className="muted small">{value.length}/{MAX_THOUGHT}</span>
    </div>
    {listening && <p className="muted small" aria-live="polite">{t("think.listening")}</p>}
    {error && <p className="error small" role="alert">{t(`think.micError.${error}`)}</p>}
    {supported && <p className="muted small">{t("think.voicePrivacy")}</p>}
  </div>;
}

/** After the reveal: what the player wrote, a checked reading of it, and the coach's comment on request. */
export function ThinkAloudReview({ gameId, index, thought, source, read, coach: initial }: {
  gameId: string; index: number; thought: string; source: "text" | "voice" | null; read: ThoughtRead | null; coach: CoachFeedback | null;
}) {
  const { t, i18n } = useTranslation("daily");
  const [coach, setCoach] = useState<CoachFeedback | null>(initial);
  const [state, setState] = useState<"idle" | "loading" | "error">("idle");
  const ask = () => {
    setState("loading");
    coachReviewMoment(gameId, index, i18n.language).then(r => { setCoach(r.coach); setState("idle"); }).catch(() => setState("error"));
  };
  const yes = (v: boolean | null | undefined) => (v ? "✓" : "✗");
  return <div className="card think-review" data-testid="think-review">
    <h3>{t("think.yours")} {source === "voice" && <span className="badge">{t("think.dictated")}</span>}</h3>
    <blockquote className="think-quote">{thought}</blockquote>
    {read && <ul className="think-checks" data-testid="think-checks">
      <li>{yes(read.mentionsOpponent)} {t("think.check.opponent")}</li>
      {read.sawReply !== null && <li>{yes(read.sawReply)} {t("think.check.reply")}</li>}
      <li>{t("think.check.candidates", { count: read.candidates.length })}{read.candidates.length > 0 && <span className="mono"> ({read.candidates.join(", ")})</span>}</li>
    </ul>}
    {coach?.status === "ok" && coach.text
      ? <><h3 className="small muted">{t("think.coachTitle")}</h3><p data-testid="think-coach">{coach.text}</p></>
      : state === "loading" ? <p className="muted small" aria-live="polite">{t("explain.loading")}</p>
      : <>
        <button type="button" className="btn" onClick={ask} data-testid="think-coach-ask">{t("think.coachAsk")}</button>
        {coach && coach.status !== "ok" && <p className="muted small">{t(`explain.status.${coach.status}`, { defaultValue: t("explain.status.unavailable") })}</p>}
        {state === "error" && <p className="muted small">{t("explain.status.unavailable")}</p>}
      </>}
  </div>;
}
