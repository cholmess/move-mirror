import { describe, expect, it } from "vitest";
import { chooseCoachPick } from "./coachPick";

describe("chooseCoachPick", () => {
  it("resumes an unfinished session first", () => {
    expect(chooseCoachPick({ session: { finishedAt: null }, finishedToday: false, pendingReviews: 3 })).toBe("resume");
  });
  it("recommends today's session before anything else", () => {
    expect(chooseCoachPick({ session: null, finishedToday: false, pendingReviews: 3 })).toBe("daily");
  });
  it("recommends a review once today's session is done", () => {
    expect(chooseCoachPick({ session: { finishedAt: "2026-12-08T10:00:00Z" }, finishedToday: true, pendingReviews: 2 })).toBe("review");
  });
  it("says stop when there is nothing left that pays off today", () => {
    expect(chooseCoachPick({ session: { finishedAt: "2026-12-08T10:00:00Z" }, finishedToday: true, pendingReviews: 0 })).toBe("done");
  });
});
