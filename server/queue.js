/**
 * Cola Stockfish — un análisis activo; evita mezcla de comandos UCI.
 *
 * Shared across users: pending jobs are grouped by `owner` and drained round-robin, so a bulk import by one
 * user cannot starve the others. `maxPerOwner` caps how many jobs one owner may have waiting at once.
 * Callers that pass no owner share the default owner, which keeps the old FIFO behaviour.
 */
const DEFAULT_OWNER = "_";

export class EvaluationQueue {
  constructor({ maxQueue = 32, jobTimeoutMs = 120_000, maxPerOwner = Infinity } = {}) {
    this.maxQueue = maxQueue;
    this.maxPerOwner = maxPerOwner;
    this.jobTimeoutMs = jobTimeoutMs;
    /** @type {Map<string, object[]>} */
    this.byOwner = new Map();
    /** Owners with pending jobs, in service order. */
    this.rotation = [];
    this.active = null;
  }

  get pending() {
    return [...this.byOwner.values()].flat();
  }

  enqueue(run, { signal, owner = DEFAULT_OWNER } = {}) {
    if (signal?.aborted) {
      return Promise.reject(new Error("aborted"));
    }

    return new Promise((resolve, reject) => {
      if (this.pendingCount() >= this.maxQueue) {
        reject(new Error("queue_full"));
        return;
      }
      if ((this.byOwner.get(owner)?.length ?? 0) >= this.maxPerOwner) {
        reject(new Error("queue_full"));
        return;
      }

      const job = {
        run,
        resolve,
        reject,
        signal,
        owner,
        onAbort: () => {
          if (this.active === job) {
            job.timedOut = true;
            job.reject(new Error("aborted"));
            this.active = null;
            this._drain();
          } else {
            this._remove(job);
            job.reject(new Error("aborted"));
          }
        },
      };

      if (signal) {
        signal.addEventListener("abort", job.onAbort, { once: true });
      }

      if (!this.byOwner.has(owner)) {
        this.byOwner.set(owner, []);
        this.rotation.push(owner);
      }
      this.byOwner.get(owner).push(job);
      this._drain();
    });
  }

  _remove(job) {
    const list = this.byOwner.get(job.owner);
    if (!list) return;
    const idx = list.indexOf(job);
    if (idx >= 0) list.splice(idx, 1);
    if (list.length === 0) {
      this.byOwner.delete(job.owner);
      this.rotation = this.rotation.filter((o) => o !== job.owner);
    }
  }

  _next() {
    const owner = this.rotation.shift();
    if (owner === undefined) return null;
    const list = this.byOwner.get(owner);
    const job = list.shift();
    if (list.length) this.rotation.push(owner);
    else this.byOwner.delete(owner);
    return job;
  }

  async _drain() {
    if (this.active) return;
    const job = this._next();
    if (!job) return;
    this.active = job;

    const timer = setTimeout(() => {
      if (this.active === job) {
        job.timedOut = true;
        job.reject(new Error("evaluation_timeout"));
        this.active = null;
        this._drain();
      }
    }, this.jobTimeoutMs);

    try {
      const result = await job.run({ signal: job.signal });
      if (!job.timedOut) job.resolve(result);
    } catch (err) {
      if (!job.timedOut) job.reject(err);
    } finally {
      clearTimeout(timer);
      if (this.active === job) {
        this.active = null;
        this._drain();
      }
    }
  }

  pendingCount() {
    let n = 0;
    for (const list of this.byOwner.values()) n += list.length;
    return n;
  }

  size() {
    return this.pendingCount() + (this.active ? 1 : 0);
  }

  /** Pending + active jobs per owner, for /health. */
  snapshotByOwner() {
    const out = {};
    for (const [owner, list] of this.byOwner) out[owner] = list.length;
    if (this.active) out[this.active.owner] = (out[this.active.owner] ?? 0) + 1;
    return out;
  }
}
