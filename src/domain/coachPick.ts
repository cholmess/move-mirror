export type CoachPickKind = "resume" | "monthly" | "lesson" | "daily" | "calc" | "review" | "done";

export interface CoachPickInput {
  session: { finishedAt?: string | null } | null;
  finishedToday: boolean;
  pendingReviews: number;
  calc?: { done: number; target: number; today: boolean } | null;
  format?: { calcFirst: boolean } | null;
  lessonToday?: { kind: "test" | "continue" | "new"; started: boolean; done: boolean } | null;
  cycle?: { reviewDue: boolean } | null;
}

/**
 * One next step, the way a coach would say it. The habit (today's session) comes first. Once it is done, a
 * "Cálculo serio" session if the week still needs one (two a week, at most one a day): long, written calculation
 * is the work quick drills cannot replace. Then a fresh game to review; after that, the right advice is to stop.
 * From about 1700 (training format "calcFirst", shared/coach/format.js) long calculation comes before the quick
 * cards on the days the week still needs it: at that level it is the main work and the quick cards the warm-down.
 * When a month of the study cycle is over, its review comes first: five minutes that set the next four weeks.
 * A lesson's test comes next once it is due, unless today's session is already done: then it waits for tomorrow. A part of a lesson
 * comes before the cards, which get shorter that day (shared/lessons/plan.js), so the day's total does not grow.
 */
export function chooseCoachPick(overview: CoachPickInput): CoachPickKind {
  if (overview.session && !overview.session.finishedAt) return "resume";
  if (overview.cycle?.reviewDue) return "monthly";
  const lesson = overview.lessonToday && !overview.lessonToday.done ? overview.lessonToday : null;
  if (lesson?.kind === "test" && (lesson.started || !overview.finishedToday)) return "lesson";
  // One long piece of work a day: a lesson part or long calculation. A full session already done also fills the day.
  if (lesson && (lesson.started || (!overview.finishedToday && !overview.calc?.today))) return "lesson";
  const calcPending = Boolean(overview.calc && overview.calc.done < overview.calc.target && !overview.calc.today && !overview.lessonToday?.started);
  if (calcPending && overview.format?.calcFirst) return "calc";
  if (!overview.finishedToday) return "daily";
  if (calcPending) return "calc";
  if (overview.pendingReviews > 0) return "review";
  return "done";
}
