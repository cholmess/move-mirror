import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { EnginePool, defaultPoolSize } from "./engine-pool.mjs";
import { EvaluationQueue } from "./queue.js";

// A tiny UCI engine: every search takes SEARCH_MS and answers e2e4.
const SEARCH_MS = 300;
const FAKE_ENGINE = `#!/usr/bin/env node
let buf = "";
process.stdin.on("data", (d) => {
  buf += d;
  let i;
  while ((i = buf.indexOf("\\n")) >= 0) {
    const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
    if (line === "uci") process.stdout.write("id name FakeFish 1\\nuciok\\n");
    else if (line === "isready") process.stdout.write("readyok\\n");
    else if (line.startsWith("go")) setTimeout(() => process.stdout.write("info depth 5 score cp 20 nodes 1000 pv e2e4 e7e5\\nbestmove e2e4\\n"), ${SEARCH_MS});
    else if (line === "quit") process.exit(0);
  }
});
`;
const START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";

let dir; let pool; let queue;

beforeAll(async () => {
  dir = mkdtempSync(path.join(tmpdir(), "mm-pool-"));
  const bin = path.join(dir, "fakefish");
  writeFileSync(bin, FAKE_ENGINE);
  chmodSync(bin, 0o755);
  pool = new EnginePool(bin, 2);
  await pool.start();
  queue = new EvaluationQueue({ jobTimeoutMs: 5000, workers: pool.engines });
});

afterAll(async () => {
  await pool.stop();
  rmSync(dir, { recursive: true, force: true });
});

const analyse = (owner) => queue.enqueue(
  ({ worker, signal }) => pool.run(worker, (engine) => engine.analyse(START, { nodes: 1000, signal })),
  { owner },
);

describe("EnginePool", () => {
  it("starts one process per engine", () => {
    expect(pool.size).toBe(2);
    expect(pool.engines.every((e) => e.isAlive)).toBe(true);
    expect(pool.engineVersion).toBe("FakeFish 1");
    expect(new Set(pool.engines.map((e) => e.proc.pid)).size).toBe(2);
  });

  it("runs two jobs in parallel on two engines", async () => {
    const t0 = Date.now();
    const results = await Promise.all([analyse("a"), analyse("b")]);
    const elapsed = Date.now() - t0;
    expect(results.map((r) => r.firstMoveUci)).toEqual(["e2e4", "e2e4"]);
    expect(elapsed).toBeLessThan(SEARCH_MS * 2 - 50);
  });

  it("a crashed engine fails only its own job and is restarted", async () => {
    const victim = pool.engines[0];
    const survivor = pool.engines[1];
    const survivorPid = survivor.proc.pid;
    const started = [];
    const job = (owner) => queue.enqueue(({ worker, signal }) => {
      started.push(worker);
      return pool.run(worker, (engine) => engine.analyse(START, { nodes: 1000, signal }));
    }, { owner });
    const first = job("a");
    const second = job("b");
    await new Promise((r) => setTimeout(r, SEARCH_MS / 3));
    expect(started).toEqual([victim, survivor]);
    victim.proc.kill("SIGKILL");

    const [a, b] = await Promise.allSettled([first, second]);
    expect(a.status).toBe("rejected");
    expect(String(a.reason.message)).toContain("engine_died");
    expect(b.status).toBe("fulfilled");
    expect(b.value.firstMoveUci).toBe("e2e4");
    expect(survivor.proc.pid).toBe(survivorPid);

    expect(victim.isAlive).toBe(true);
    expect(pool.restarts).toBeGreaterThanOrEqual(1);
    const again = await Promise.all([analyse("a"), analyse("b")]);
    expect(again.map((r) => r.firstMoveUci)).toEqual(["e2e4", "e2e4"]);
  });

  it("defaults to 2 engines in production and 1 locally", () => {
    expect(defaultPoolSize({ NODE_ENV: "production" })).toBe(2);
    expect(defaultPoolSize({})).toBe(1);
    expect(defaultPoolSize({ STOCKFISH_POOL_SIZE: "3" })).toBe(3);
    expect(defaultPoolSize({ STOCKFISH_POOL_SIZE: "0", NODE_ENV: "production" })).toBe(2);
  });
});

describe("EvaluationQueue with several workers", () => {
  it("keeps round-robin fairness and serves low priority last", async () => {
    const q = new EvaluationQueue({ jobTimeoutMs: 5000, workers: ["w1", "w2"] });
    const order = [];
    let release; const gate = new Promise((r) => { release = r; });
    const blockers = [q.enqueue(() => gate, { owner: "x" }), q.enqueue(() => gate, { owner: "x" })];
    const job = (tag) => async ({ worker }) => { order.push(tag); expect(["w1", "w2"]).toContain(worker); return tag; };
    const all = [
      q.enqueue(job("low-a"), { owner: "a", priority: "low" }),
      q.enqueue(job("a0"), { owner: "a" }),
      q.enqueue(job("a1"), { owner: "a" }),
      q.enqueue(job("b0"), { owner: "b" }),
    ];
    release("done");
    await Promise.all([...blockers, ...all]);
    expect(order).toEqual(["a0", "b0", "a1", "low-a"]);
  });

  it("keeps a timed-out job's worker reserved until its code settles", async () => {
    const q = new EvaluationQueue({ jobTimeoutMs: 30, workers: ["only"] });
    let sawAbort = false;
    const slow = q.enqueue(({ signal }) => new Promise((resolve) => {
      signal.addEventListener("abort", () => { sawAbort = true; setTimeout(() => resolve("late"), 20); });
    }));
    const next = q.enqueue(async () => (sawAbort ? "after" : "overlap"));
    await expect(slow).rejects.toThrow("evaluation_timeout");
    expect(await next).toBe("after");
  });
});
