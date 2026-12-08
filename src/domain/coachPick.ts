export type CoachPickKind = "resume" | "daily" | "review" | "done";

export interface CoachPickInput {
  session: { finishedAt?: string | null } | null;
  finishedToday: boolean;
  pendingReviews: number;
}

/**
 * One next step, the way a coach would say it. The habit (today's session) comes first; once it is
 * done, a fresh game to review is worth more than more drills; after that, the right advice is to stop.
 */
export function chooseCoachPick(overview: CoachPickInput): CoachPickKind {
  if (overview.session && !overview.session.finishedAt) return "resume";
  if (!overview.finishedToday) return "daily";
  if (overview.pendingReviews > 0) return "review";
  return "done";
}
