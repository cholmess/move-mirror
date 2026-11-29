/**
 * Stockfish job queue, shared across users.
 *
 * - `workers` is the list of engines (or any resources) jobs run on. Each worker runs one job at a time, so jobs
 *   never mix UCI commands on one process; with N workers, N jobs run in parallel. The worker is passed to the
 *   job as `run({ signal, worker })`. The default is a single `null` worker (one job at a time, as before).
 * - Pending jobs are grouped by `owner` and drained round-robin, so a bulk import by one user cannot starve the
 *   others. `maxPerOwner` caps how many jobs one owner may have waiting at once.
 * - `priority: "low"` jobs (background backlog analysis) run only when no normal job is waiting.
 * - A job that times out or is aborted is rejected at once, but its worker stays reserved until the job's own
 *   code settles, so a still-running search is never interleaved with the next one.
 */
const DEFAULT_OWNER = "_";
const PRIORITIES = ["normal", "low"];

function lane() {
  return { byOwner: new Map(), rotation: [] };
}

export class EvaluationQueue {
  constructor({ maxQueue = 32, jobTimeoutMs = 120_000, maxPerOwner = Infinity, workers = [null] } = {}) {
    this.maxQueue = maxQueue;
    this.maxPerOwner = maxPerOwner;
    this.jobTimeoutMs = jobTimeoutMs;
    this.workers = workers.length ? [...workers] : [null];
    this.lanes = { normal: lane(), low: lane() };
    /** Worker index -> running job. */
    this.running = new Map();
  }

  /** The first running job, kept for callers that only knew a single active job. */
  get active() {
    return this.running.values().next().value ?? null;
  }

  get concurrency() {
    return this.workers.length;
  }

  get pending() {
    return PRIORITIES.flatMap((p) => [...this.lanes[p].byOwner.values()].flat());
  }

  enqueue(run, { signal, owner = DEFAULT_OWNER, priority = "normal" } = {}) {
    if (signal?.aborted) {
      return Promise.reject(new Error("aborted"));
    }
    const laneName = priority === "low" ? "low" : "normal";

    return new Promise((resolve, reject) => {
      if (this.pendingCount() >= this.maxQueue) {
        reject(new Error("queue_full"));
        return;
      }
      if (this.pendingCountFor(owner) >= this.maxPerOwner) {
        reject(new Error("queue_full"));
        return;
      }

      const job = {
        run,
        resolve,
        reject,
        signal,
        owner,
        lane: laneName,
        settled: false,
        onAbort: () => {
          if (job.workerIndex !== undefined) {
            this._finishEarly(job, new Error("aborted"));
          } else {
            this._remove(job);
            job.settled = true;
            job.reject(new Error("aborted"));
          }
        },
      };

      if (signal) {
        signal.addEventListener("abort", job.onAbort, { once: true });
      }

      const l = this.lanes[laneName];
      if (!l.byOwner.has(owner)) {
        l.byOwner.set(owner, []);
        l.rotation.push(owner);
      }
      l.byOwner.get(owner).push(job);
      this._drain();
    });
  }

  /** Rejects a running job now (timeout or abort); its worker is released when the job's code settles. */
  _finishEarly(job, error) {
    if (job.settled) return;
    job.settled = true;
    job.reject(error);
  }

  _remove(job) {
    const l = this.lanes[job.lane];
    const list = l.byOwner.get(job.owner);
    if (!list) return;
    const idx = list.indexOf(job);
    if (idx >= 0) list.splice(idx, 1);
    if (list.length === 0) {
      l.byOwner.delete(job.owner);
      l.rotation = l.rotation.filter((o) => o !== job.owner);
    }
  }

  _next() {
    for (const p of PRIORITIES) {
      const l = this.lanes[p];
      const owner = l.rotation.shift();
      if (owner === undefined) continue;
      const list = l.byOwner.get(owner);
      const job = list.shift();
      if (list.length) l.rotation.push(owner);
      else l.byOwner.delete(owner);
      return job;
    }
    return null;
  }

  _freeWorker() {
    for (let i = 0; i < this.workers.length; i += 1) if (!this.running.has(i)) return i;
    return -1;
  }

  _drain() {
    for (;;) {
      const index = this._freeWorker();
      if (index < 0) return;
      const job = this._next();
      if (!job) return;
      this._start(job, index);
    }
  }

  async _start(job, index) {
    job.workerIndex = index;
    this.running.set(index, job);
    // The job sees one signal that fires on the caller's abort or on the queue timeout, so it can stop early.
    const controller = new AbortController();
    const forward = () => controller.abort();
    if (job.signal?.aborted) controller.abort();
    else job.signal?.addEventListener?.("abort", forward, { once: true });
    const timer = setTimeout(() => {
      this._finishEarly(job, new Error("evaluation_timeout"));
      controller.abort();
    }, this.jobTimeoutMs);
    try {
      const result = await job.run({ signal: controller.signal, worker: this.workers[index] });
      if (!job.settled) { job.settled = true; job.resolve(result); }
    } catch (err) {
      if (!job.settled) { job.settled = true; job.reject(err); }
    } finally {
      clearTimeout(timer);
      job.signal?.removeEventListener?.("abort", job.onAbort);
      job.signal?.removeEventListener?.("abort", forward);
      this.running.delete(index);
      this._drain();
    }
  }

  pendingCountFor(owner) {
    return PRIORITIES.reduce((n, p) => n + (this.lanes[p].byOwner.get(owner)?.length ?? 0), 0);
  }

  pendingCount() {
    let n = 0;
    for (const p of PRIORITIES) for (const list of this.lanes[p].byOwner.values()) n += list.length;
    return n;
  }

  size() {
    return this.pendingCount() + this.running.size;
  }

  /** Pending + running jobs per owner, for /health. */
  snapshotByOwner() {
    const out = {};
    for (const p of PRIORITIES) for (const [owner, list] of this.lanes[p].byOwner) out[owner] = (out[owner] ?? 0) + list.length;
    for (const job of this.running.values()) out[job.owner] = (out[job.owner] ?? 0) + 1;
    return out;
  }
}
