import { describe, expect, it } from "vitest";
import { CLARITY_RULES, assessError, decidedPosition, flaggedForConfirmation, missesMate } from "./clarity.js";

const cp = (n) => ({ score: { cp: n, mate: null, numeric: n } });
const mate = (n) => ({ score: { cp: null, mate: n, numeric: n > 0 ? 100_000 - n : -100_000 - n } });

describe("clear errors (clear-error-v1)", () => {
  it("flags for deep confirmation from the error floor, and missed mates", () => {
    expect(flaggedForConfirmation({ cpLoss: CLARITY_RULES.errorFloorCp, ...{ best: cp(0), played: cp(-35) } })).toBe(true);
    expect(flaggedForConfirmation({ cpLoss: 20, best: cp(0), played: cp(-20) })).toBe(false);
    expect(flaggedForConfirmation({ cpLoss: 0, best: mate(3), played: mate(3) })).toBe(false);
    expect(missesMate(mate(2), cp(900))).toBe(true);
    expect(flaggedForConfirmation({ cpLoss: 10, best: mate(2), played: cp(900) })).toBe(true);
  });

  it("shows a confirmed loss from a balanced position", () => {
    expect(assessError({ cpLoss: 250, best: cp(30), played: cp(-220), confirmed: true, shallowLoss: 240, lossThreshold: 120 }))
      .toEqual({ error: true, clear: true, reason: null });
  });

  it("does not show a verdict that was not confirmed at the deep budget", () => {
    expect(assessError({ cpLoss: 250, best: cp(30), played: cp(-220), confirmed: false, lossThreshold: 120 }).reason).toBe("not_confirmed");
  });

  it("does not show a loss when the player is still clearly winning, or was already lost", () => {
    expect(assessError({ cpLoss: 400, best: cp(900), played: cp(500), confirmed: true, shallowLoss: 400, lossThreshold: 120 }).reason).toBe("still_winning");
    expect(assessError({ cpLoss: 10, best: mate(4), played: cp(800), confirmed: true, lossThreshold: 120 }).reason).toBe("still_winning");
    // A missed short mate is a fact, shown even when the player stays winning.
    expect(assessError({ cpLoss: 99_000, best: mate(1), played: cp(900), confirmed: true, lossThreshold: 120 }).clear).toBe(true);
    expect(assessError({ cpLoss: 300, best: cp(-500), played: cp(-800), confirmed: true, shallowLoss: 300, lossThreshold: 120 }).reason).toBe("already_lost");
    // Walking into mate is never "still winning".
    expect(assessError({ cpLoss: 100_400, best: cp(400), played: mate(-2), confirmed: true, shallowLoss: 100_000, lossThreshold: 120 }).clear).toBe(true);
  });

  it("a missed mate is shown when the alternative is no longer clearly winning", () => {
    expect(assessError({ cpLoss: 100_000, best: mate(2), played: cp(100), confirmed: true, shallowLoss: 100_000, lossThreshold: 120 }).clear).toBe(true);
  });

  it("treats a deep loss just over the threshold as borderline unless the shallow search agreed", () => {
    expect(assessError({ cpLoss: 130, best: cp(20), played: cp(-110), confirmed: true, shallowLoss: 90, lossThreshold: 120 }).reason).toBe("borderline");
    expect(assessError({ cpLoss: 130, best: cp(20), played: cp(-110), confirmed: true, shallowLoss: 125, lossThreshold: 120 }).clear).toBe(true);
    expect(assessError({ cpLoss: 145, best: cp(20), played: cp(-125), confirmed: true, shallowLoss: 60, lossThreshold: 120 }).clear).toBe(true);
  });

  it("is not an error below the threshold", () => {
    expect(assessError({ cpLoss: 90, best: cp(0), played: cp(-90), confirmed: true, lossThreshold: 120 })).toEqual({ error: false, clear: false, reason: null });
  });

  it("names decided positions for quiet inaccuracies", () => {
    expect(decidedPosition({ best: cp(700), played: cp(600) })).toBe("still_winning");
    expect(decidedPosition({ best: cp(-400), played: cp(-480) })).toBe("already_lost");
    expect(decidedPosition({ best: cp(80), played: cp(-10) })).toBeNull();
  });
});
