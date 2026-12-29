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
  it("recommends serious calculation after the session while the week still needs it, once a day", () => {
    const done = { session: { finishedAt: "2026-12-08T10:00:00Z" }, finishedToday: true, pendingReviews: 2 };
    expect(chooseCoachPick({ ...done, calc: { done: 0, target: 2, today: false } })).toBe("calc");
    expect(chooseCoachPick({ ...done, calc: { done: 1, target: 2, today: true } })).toBe("review");
    expect(chooseCoachPick({ ...done, calc: { done: 2, target: 2, today: false } })).toBe("review");
    expect(chooseCoachPick({ session: null, finishedToday: false, pendingReviews: 0, calc: { done: 0, target: 2, today: false } })).toBe("daily");
  });
  it("puts long calculation before the quick cards when the level's format says so", () => {
    const fresh = { session: null, finishedToday: false, pendingReviews: 0, format: { calcFirst: true } };
    expect(chooseCoachPick({ ...fresh, calc: { done: 0, target: 3, today: false } })).toBe("calc");
    expect(chooseCoachPick({ ...fresh, calc: { done: 1, target: 3, today: true } })).toBe("daily");
    expect(chooseCoachPick({ ...fresh, calc: { done: 3, target: 3, today: false } })).toBe("daily");
    expect(chooseCoachPick({ ...fresh, session: { finishedAt: null }, calc: { done: 0, target: 3, today: false } })).toBe("resume");
    expect(chooseCoachPick({ ...fresh, format: { calcFirst: false }, calc: { done: 0, target: 2, today: false } })).toBe("daily");
  });
  it("puts a lesson's test first once it is due, after a session in progress and the monthly review", () => {
    const fresh = { session: null, finishedToday: false, pendingReviews: 0, lessonToday: { kind: "test" as const, started: false, done: false } };
    expect(chooseCoachPick(fresh)).toBe("lesson");
    // Today's session already done: the test waits for tomorrow, unless it has begun.
    expect(chooseCoachPick({ ...fresh, finishedToday: true })).toBe("done");
    expect(chooseCoachPick({ ...fresh, finishedToday: true, lessonToday: { ...fresh.lessonToday, started: true } })).toBe("lesson");
    expect(chooseCoachPick({ ...fresh, lessonToday: null })).toBe("daily");
    expect(chooseCoachPick({ ...fresh, cycle: { reviewDue: true } })).toBe("monthly");
    expect(chooseCoachPick({ ...fresh, session: { finishedAt: null } })).toBe("resume");
  });
  it("puts a lesson part before the cards, never on top of a full day", () => {
    const part = { kind: "continue" as const, started: false, done: false };
    const fresh = { session: null, finishedToday: false, pendingReviews: 0, format: { calcFirst: true }, calc: { done: 0, target: 3, today: false }, lessonToday: part };
    expect(chooseCoachPick(fresh)).toBe("lesson");
    expect(chooseCoachPick({ ...fresh, finishedToday: true, calc: { done: 3, target: 3, today: false } })).toBe("done");
    expect(chooseCoachPick({ ...fresh, calc: { done: 1, target: 3, today: true } })).toBe("daily");
    // Begun and left half way: finish it. Finished for today: the cards, and no long calculation on top.
    expect(chooseCoachPick({ ...fresh, finishedToday: true, lessonToday: { ...part, started: true } })).toBe("lesson");
    expect(chooseCoachPick({ ...fresh, lessonToday: { ...part, started: true, done: true } })).toBe("daily");
    expect(chooseCoachPick({ ...fresh, finishedToday: true, lessonToday: { ...part, started: true, done: true } })).toBe("done");
  });
  it("puts the monthly review of the study cycle first, after a session in progress", () => {
    const fresh = { session: null, finishedToday: false, pendingReviews: 1, format: { calcFirst: true }, calc: { done: 0, target: 3, today: false } };
    expect(chooseCoachPick({ ...fresh, cycle: { reviewDue: true } })).toBe("monthly");
    expect(chooseCoachPick({ ...fresh, cycle: { reviewDue: false } })).toBe("calc");
    expect(chooseCoachPick({ ...fresh, session: { finishedAt: null }, cycle: { reviewDue: true } })).toBe("resume");
  });
});
