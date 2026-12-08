import { useTranslation } from "react-i18next";
import { useApp } from "../context/AppContext";
import { useValidationLedger } from "../hooks/useValidationLedger";
import { formatDateTime } from "../i18n/presenters";
import type { SupportedLocale } from "../i18n/types";

/** Server-side training checklist (lesson, exercises, sessions, days) that gates measuring new games. */
export function ValidationLedgerCard() {
  const { t, i18n } = useTranslation(["dashboard", "common"]);
  const { state } = useApp();
  const { status: validationStatus } = useValidationLedger(state);
  const locale = i18n.language as SupportedLocale;
  return (
  <section className="card" data-testid="validation-ledger-card">
    <h2>{t("dashboard:validation.title")}</h2>
    {validationStatus ? (
      <>
        <ul className="stat-list">
          <li>
            {t("dashboard:validation.lesson")}:{" "}
            {validationStatus.lessonCompleted
              ? t("dashboard:validation.lessonDone")
              : t("dashboard:validation.lessonPending")}
          </li>
          <li>
            {t("dashboard:validation.exercises")}: {validationStatus.exercises.done}/
            {validationStatus.exercises.required}
          </li>
          <li>
            {t("dashboard:validation.verified")}: {validationStatus.verifiedSuccesses.done}/
            {validationStatus.verifiedSuccesses.required}
          </li>
          <li>
            {t("dashboard:validation.sessions")}: {validationStatus.sessions.done}/
            {validationStatus.sessions.required}
          </li>
          <li>
            {t("dashboard:validation.days")}: {validationStatus.days.done}/{validationStatus.days.required}
          </li>
          <li>
            {t("dashboard:validation.qualification")}:{" "}
            {validationStatus.qualificationReached
              ? t("dashboard:validation.qualificationReached", {
                  date: validationStatus.qualificationReachedAt
                    ? formatDateTime(validationStatus.qualificationReachedAt, locale)
                    : "",
                })
              : t("dashboard:validation.qualificationPending")}
          </li>
        </ul>
        <p className="muted small">
          {validationStatus.qualificationReached
            ? t("dashboard:validation.afterQualified")
            : t(`dashboard:validation.next.${validationStatus.nextAction ?? "continue_training"}`, {
                count: validationStatus.exercisesRemaining,
              })}
        </p>
      </>
    ) : (
      <p className="muted">{t("dashboard:validation.loading")}</p>
    )}
  </section>
  );
}
