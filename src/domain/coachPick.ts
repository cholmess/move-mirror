export type CoachPickKind = "resume" | "daily" | "calc" | "review" | "done";

export interface CoachPickInput {
  session: { finishedAt?: string | null } | null;
  finishedToday: boolean;
  pendingReviews: number;
  calc?: { done: number; target: number; today: boolean } | null;
}

/**
 * One next step, the way a coach would say it. The habit (today's session) comes first. Once it is done, a
 * "Cálculo serio" session if the week still needs one (two a week, at most one a day): long, written calculation
 * is the work quick drills cannot replace. Then a fresh game to review; after that, the right advice is to stop.
 */
export function chooseCoachPick(overview: CoachPickInput): CoachPickKind {
  if (overview.session && !overview.session.finishedAt) return "resume";
  if (!overview.finishedToday) return "daily";
  if (overview.calc && overview.calc.done < overview.calc.target && !overview.calc.today) return "calc";
  if (overview.pendingReviews > 0) return "review";
  return "done";
}
