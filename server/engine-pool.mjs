import { StockfishEngine } from "./stockfish.mjs";

/** Errors after which an engine's state is unknown (dead, or a search may still be running): restart it. */
const RESTART_ERRORS = ["engine_died", "engine_timeout", "analysis_timeout", "aborted"];

export function defaultPoolSize(env = process.env) {
  const fromEnv = Number.parseInt(env.STOCKFISH_POOL_SIZE ?? "", 10);
  if (Number.isFinite(fromEnv) && fromEnv >= 1) return Math.min(fromEnv, 16);
  return env.NODE_ENV === "production" ? 2 : 1;
}

/**
 * N independent Stockfish processes, each with one search thread and the usual hash. The evaluation queue hands
 * each job one engine; a crash in one engine only fails that job, and the engine is restarted for the next one.
 */
export class EnginePool {
  constructor(enginePath, size = 1, { factory = (p) => new StockfishEngine(p) } = {}) {
    this.enginePath = enginePath;
    this.engines = Array.from({ length: Math.max(1, size) }, () => factory(enginePath));
    this.restarts = 0;
  }

  get size() {
    return this.engines.length;
  }

  get engineVersion() {
    return this.engines.find((e) => e.engineVersion)?.engineVersion ?? null;
  }

  get engineSha256() {
    return this.engines[0]?.engineSha256 ?? null;
  }

  /** Starts every engine; succeeds if at least one starts. */
  async start() {
    const results = await Promise.allSettled(this.engines.map((e) => e.start()));
    const failed = results.filter((r) => r.status === "rejected");
    if (failed.length === results.length) throw failed[0].reason;
    return { started: results.length - failed.length, failed: failed.length };
  }

  async stop() {
    await Promise.allSettled(this.engines.map((e) => e.stop()));
  }

  async restartEngine(engine) {
    this.restarts += 1;
    try {
      await engine.restart();
    } catch {
      /* the next job's start() retries */
    }
  }

  /** Runs `fn(engine)`; if the engine died or was left mid-search, restarts it before rethrowing. */
  async run(engine, fn) {
    try {
      return await fn(engine);
    } catch (err) {
      if (RESTART_ERRORS.some((code) => String(err?.message ?? err).includes(code))) await this.restartEngine(engine);
      throw err;
    }
  }

  /** Fallback for code paths that run outside the queue: the first engine. */
  analyseMultiPv(...args) {
    return this.engines[0].analyseMultiPv(...args);
  }
}
