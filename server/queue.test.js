import { describe, it, expect } from "vitest";
import { EvaluationQueue } from "./queue.js";

describe("EvaluationQueue", () => {
  it("FIFO serializes jobs", async () => {
    const q = new EvaluationQueue({ jobTimeoutMs: 5000 });
    const order = [];

    const p1 = q.enqueue(async () => {
      order.push(1);
      await new Promise((r) => setTimeout(r, 30));
      return "a";
    });
    const p2 = q.enqueue(async () => {
      order.push(2);
      return "b";
    });

    expect(await p1).toBe("a");
    expect(await p2).toBe("b");
    expect(order).toEqual([1, 2]);
  });

  it("timeout yields rejection", async () => {
    const q = new EvaluationQueue({ jobTimeoutMs: 40 });
    await expect(
      q.enqueue(async () => {
        await new Promise((r) => setTimeout(r, 200));
        return 1;
      })
    ).rejects.toThrow(/timeout/);
  });
});

describe("EvaluationQueue fairness across users", () => {
  it("drains owners round-robin so one bulk import cannot starve others", async () => {
    const q = new EvaluationQueue({ jobTimeoutMs: 5000 });
    const order = [];
    const job = (tag) => async () => { order.push(tag); await new Promise((r) => setTimeout(r, 1)); return tag; };
    const all = [];
    for (let i = 0; i < 4; i++) all.push(q.enqueue(job(`a${i}`), { owner: "a" }));
    all.push(q.enqueue(job("b0"), { owner: "b" }));
    all.push(q.enqueue(job("c0"), { owner: "c" }));
    await Promise.all(all);
    expect(order.slice(0, 4)).toEqual(["a0", "a1", "b0", "c0"]);
  });

  it("caps pending jobs per owner", async () => {
    const q = new EvaluationQueue({ jobTimeoutMs: 5000, maxPerOwner: 2 });
    let release; const gate = new Promise((r) => { release = r; });
    const running = q.enqueue(() => gate, { owner: "a" });
    const p1 = q.enqueue(async () => 1, { owner: "a" });
    const p2 = q.enqueue(async () => 2, { owner: "a" });
    await expect(q.enqueue(async () => 3, { owner: "a" })).rejects.toThrow("queue_full");
    const other = q.enqueue(async () => "b", { owner: "b" });
    release("done");
    expect(await Promise.all([running, p1, p2, other])).toEqual(["done", 1, 2, "b"]);
  });
});
