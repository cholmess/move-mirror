import { useTranslation } from "react-i18next";
import { localizeSan } from "../../domain/scoresheet";
import type { LessonItem, LessonState } from "../../api/lessonClient";

export const KEY = "rgba(110,231,183,.5)";
export const WRONG = "rgba(248,113,113,.5)";
export const PICKED = "rgba(255,210,70,.6)";
export const paint = (squares: string[] | undefined, color = KEY) => Object.fromEntries((squares ?? []).map((s) => [s, color]));

/** Moves as the player writes them in their language. */
export function useSan() { const { i18n } = useTranslation(); return (san: string) => localizeSan(san, i18n.language); }

export interface ExerciseProps<T extends LessonItem = LessonItem> {
  lesson: LessonState; item: T; busy: boolean; setLesson: (l: LessonState) => void; run: <R>(fn: () => Promise<R>) => Promise<R | null>;
}

/** Where the player is in the part, and how much help there is. `full` says what the lesson shows with full help. */
export function ExerciseHead({ lesson, item, full }: { lesson: LessonState; item: LessonItem; full: string }) {
  const { t } = useTranslation("lessons");
  const progress = lesson.progress!;
  return <>
    <div className="exam-head">
      <p className="muted small">{t(`part.${lesson.phase}`, { n: progress.index + 1, total: progress.total })}</p>
      <ol className="exam-strip" aria-hidden="true">{progress.marks.map((m, i) => <li key={i} className={`exam-dot exam-dot-${m === "solved" ? "passed" : m === "failed" ? "failed" : i === progress.index ? "now" : "todo"}`}>{i + 1}</li>)}</ol>
    </div>
    {lesson.phase !== "practice" && progress.index === 0 && item.needsAnswer && <p>{t(`intro.${lesson.phase}`)}</p>}
    {lesson.phase === "practice" && !item.finished && <p className="muted small" data-testid="lesson-help-level">{item.help === "full" ? full : t(`help.${item.help}`)}</p>}
  </>;
}
