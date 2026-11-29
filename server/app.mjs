/**
 * MoveMirror engine service.
 *
 * Shared, read-mostly resources (Stockfish + its queue, engine cache, explanation cache, puzzle bank, defense
 * dataset, Fase 2 data) live once per process. Everything that belongs to a player lives in a per-user context
 * built on first use by `getUserContext(userId)` and kept in memory.
 *
 * Modes (MOVE_MIRROR_MODE):
 * - `local` (default outside production): no login, every request is the implicit `local` user, whose data is
 *   today's `data/` layout until `npm run users:migrate-local` moves it to `data/users/local/`.
 * - `pilot`: invitation links (`/join/<token>`) set a signed session cookie; `/api/*` requires it.
 */
import http from "node:http";
import { existsSync } from "node:fs";
import path from "node:path";
import { Chess } from "chess.js";
import { StockfishEngine } from "./stockfish.mjs";
import { EvalCache, sanitizeCacheDir } from "./cache.js";
import { EvalMetrics } from "./metrics.js";
import { EvaluationQueue } from "./queue.js";
import { runEvaluation } from "./evaluator.mjs";
import { BUDGET_SHALLOW } from "../shared/evaluation/budgets.js";
import { createStore } from "./transfer/store.mjs";
import { createTransferRouter } from "./transfer/routes.mjs";
import { createDefenseRouter } from "./defense/routes.mjs";
import { createGamesStore } from "./games/store.mjs";
import { createGamesRouter } from "./games/routes.mjs";
import { PILOT_COACHING_POLICY_ID, LEGACY_COACHING_POLICY } from "./games/model.mjs";
import { createScoresheetRouter } from "./scoresheets/routes.mjs";
import { createSparringStore } from "./sparring/store.mjs";
import { createSparringService } from "./sparring/service.mjs";
import { createSparringRouter } from "./sparring/routes.mjs";
import { createValidationStore } from "./validation/store.mjs";
import { createValidationService } from "./validation/service.mjs";
import { createValidationRouter } from "./validation/routes.mjs";
import { createTrainingPlanService } from "./coach/training-plan.mjs";
import { createCoachStore } from "./coach/store.mjs";
import { createPatternStore } from "./patterns/store.mjs";
import { createPatternService } from "./patterns/service.mjs";
import { createPatternRouter } from "./patterns/routes.mjs";
import { createOpenAIPedagogicalCoach } from "./patterns/pedagogical-coach.mjs";
import { createCoachService } from "./coach/service.mjs";
import { createCoachRouter } from "./coach/routes.mjs";
import { createDailyStore } from "./daily/store.mjs";
import { createDailyService } from "./daily/service.mjs";
import { createDailyRouter } from "./daily/routes.mjs";
import { createExplainService, DEFAULT_RATING_RANGE, ratingRangeAround } from "./explain/service.mjs";
import { createImportService } from "./games/import-service.mjs";
import { createUserRegistry, LOCAL_USER_ID, isValidUserId } from "./auth/users.mjs";
import {
  SESSION_COOKIE, createSessionValue, parseCookies, sessionCookieHeader, verifySessionValue,
} from "./auth/session.mjs";

export function resolveMode(env = process.env) {
  const mode = env.MOVE_MIRROR_MODE ?? (env.NODE_ENV === "production" ? "pilot" : "local");
  if (mode !== "local" && mode !== "pilot") throw new Error(`MOVE_MIRROR_MODE must be local or pilot, got ${mode}`);
  return mode;
}

function json(res, status, body, headers = {}) {
  res.writeHead(status, { "Content-Type": "application/json", ...headers });
  res.end(JSON.stringify(body));
}

function uciFromSan(fen, san) {
  const chess = new Chess(fen);
  const move = chess.move(san);
  if (!move) return null;
  return move.from + move.to + (move.promotion ?? "");
}

function isLegalUci(fen, uci) {
  try {
    const chess = new Chess(fen);
    return chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci.length > 4 ? uci[4] : undefined }) !== null;
  } catch {
    return false;
  }
}

function opponentReplySan(fen, playedUci, replyUci) {
  if (!replyUci) return null;
  try {
    const chess = new Chess(fen);
    chess.move({ from: playedUci.slice(0, 2), to: playedUci.slice(2, 4), promotion: playedUci.length > 4 ? playedUci[4] : undefined });
    const c2 = new Chess(chess.fen());
    const m = c2.move({ from: replyUci.slice(0, 2), to: replyUci.slice(2, 4), promotion: replyUci.length > 4 ? replyUci[4] : undefined });
    return m?.san ?? null;
  } catch {
    return null;
  }
}

export function createApp({ root, env = process.env, startEngine = true, log = console } = {}) {
  const ROOT = root;
  const mode = resolveMode(env);
  const resolveRoot = (value, fallback) => (value ? path.resolve(ROOT, value) : path.join(ROOT, fallback));
  const DATA_ROOT = resolveRoot(env.MOVE_MIRROR_DATA_DIR, "data");
  const CACHE_DIR = env.ENGINE_CACHE_DIR ?? path.join(DATA_ROOT, "engine-cache");
  const METRICS_FILE = path.join(CACHE_DIR, "metrics.json");
  const ENGINE_PATH = env.STOCKFISH_PATH ?? "stockfish";
  const MAX_QUEUE = Number(env.ENGINE_MAX_QUEUE ?? 32);
  const MAX_PER_USER = Number(env.ENGINE_MAX_PENDING_PER_USER ?? 8);
  const JOB_TIMEOUT_MS = Number(env.ENGINE_JOB_TIMEOUT_MS ?? 120_000);
  const SESSION_SECRET = env.SESSION_SECRET ?? "";
  const ADMIN_USER_ID = env.ADMIN_USER_ID ?? null;
  const SECURE_COOKIE = env.COOKIE_SECURE !== "0";
  const DEFENSE_FILE = path.join(DATA_ROOT, "defense/defense-lab-v1.json");

  if (mode === "pilot" && SESSION_SECRET.length < 32) {
    throw new Error("SESSION_SECRET (>= 32 chars) is required when MOVE_MIRROR_MODE=pilot");
  }

  let engine = null;
  let engineAvailable = false;
  const cache = new EvalCache(CACHE_DIR);
  const metrics = new EvalMetrics(METRICS_FILE);
  const queue = new EvaluationQueue({ maxQueue: MAX_QUEUE, jobTimeoutMs: JOB_TIMEOUT_MS, maxPerOwner: MAX_PER_USER });
  sanitizeCacheDir(CACHE_DIR);

  const registry = createUserRegistry(path.join(DATA_ROOT, "users.json"));
  const explainService = createExplainService({
    cacheFile: path.resolve(ROOT, env.EXPLAIN_CACHE_FILE ?? path.join(DATA_ROOT, "explain/cache.json")),
  });
  const puzzleBankFile = path.resolve(ROOT, env.PUZZLE_BANK_FILE ?? path.join(DATA_ROOT, "puzzles/bank.json"));

  function unverifiedPayload(error, extra = {}) {
    metrics.recordError();
    return {
      ok: true, status: "unverified", verified: false, cpLoss: null, best: null, played: null,
      opponentReplyUci: null, opponentReplySan: null,
      engineVersion: engine?.engineVersion ?? null, engineSha256: engine?.engineSha256 ?? null,
      evalBudgetId: BUDGET_SHALLOW.id, evalInitialBudgetId: BUDGET_SHALLOW.id, evalFinalBudgetId: BUDGET_SHALLOW.id,
      evalEscalated: false, evalEscalationReason: null, evalInitialStatus: null, evalFinalStatus: "unverified",
      evalCriterionVersion: "engine-validated-v2", evalPipelineVersion: "eval-pipeline-v0.2.2",
      nodesUsed: 0, cacheHit: false, error, ...extra,
    };
  }

  function illegalPayload() {
    return {
      ok: true, status: "illegal", verified: true, cpLoss: null, best: null, played: null,
      opponentReplyUci: null, opponentReplySan: null, engineVersion: null, engineSha256: null,
      evalBudgetId: BUDGET_SHALLOW.id, evalInitialBudgetId: BUDGET_SHALLOW.id, evalFinalBudgetId: BUDGET_SHALLOW.id,
      evalEscalated: false, evalEscalationReason: null, evalInitialStatus: "illegal", evalFinalStatus: "illegal",
      evalCriterionVersion: "engine-validated-v2", evalPipelineVersion: "eval-pipeline-v0.2.2",
      nodesUsed: 0, cacheHit: false, error: null,
    };
  }

  async function handleEvaluate(body, signal, owner = LOCAL_USER_ID) {
    const { fen, moveSan, moveUci, referenceBestUci } = body;
    if (!fen || typeof fen !== "string") return unverifiedPayload("invalid_fen");
    try {
      // eslint-disable-next-line no-new
      new Chess(fen);
    } catch {
      return unverifiedPayload("invalid_fen");
    }
    const uci = moveUci ?? (moveSan && typeof moveSan === "string" ? uciFromSan(fen, moveSan) : null);
    if (!uci || !isLegalUci(fen, uci)) return illegalPayload();
    if (!engineAvailable || !engine) return unverifiedPayload("engine_unavailable");

    try {
      const result = await queue.enqueue(
        async ({ signal: jobSignal }) => {
          try {
            return await runEvaluation({ fen, playedUci: uci, referenceBestUci: referenceBestUci ?? null, engine, cache, metrics, signal: jobSignal });
          } catch (err) {
            if (String(err.message).includes("engine_died")) await engine.restart();
            throw err;
          }
        },
        { signal, owner },
      );
      return { ...result, opponentReplySan: opponentReplySan(fen, uci, result.opponentReplyUci) };
    } catch (err) {
      return unverifiedPayload(String(err.message ?? err));
    }
  }

  /** Where a user's data lives. The local user keeps today's layout (and env overrides) until migrated. */
  function userPaths(userId) {
    const base = path.join(DATA_ROOT, "users", userId);
    if (userId === LOCAL_USER_ID && !existsSync(base)) {
      return {
        legacy: true,
        userDataRoot: DATA_ROOT,
        games: resolveRoot(env.GAMES_DATA_DIR, "data/games"),
        transfer: path.join(DATA_ROOT, "transfer"),
        patterns: resolveRoot(env.PATTERNS_DATA_DIR, "data/patterns"),
        sparring: resolveRoot(env.SPARRING_DATA_DIR, "data/sparring"),
        validation: resolveRoot(env.VALIDATION_DATA_DIR, "data/validation"),
        coachRoot: resolveRoot(env.COACH_DATA_DIR, "data"),
        daily: resolveRoot(env.DAILY_DATA_DIR, "data/daily"),
        base: DATA_ROOT,
      };
    }
    return {
      legacy: false,
      userDataRoot: base,
      games: path.join(base, "games"),
      transfer: path.join(base, "transfer"),
      patterns: path.join(base, "patterns"),
      sparring: path.join(base, "sparring"),
      validation: path.join(base, "validation"),
      coachRoot: base,
      daily: path.join(base, "daily"),
      base,
    };
  }

  /** @type {Map<string, ReturnType<typeof buildContext>>} */
  const contexts = new Map();

  function buildContext(userId) {
    const paths = userPaths(userId);
    const isLocal = userId === LOCAL_USER_ID;
    const evaluate = (body, signal) => handleEvaluate(body, signal, userId);
    const ownedQueue = { enqueue: (run, opts = {}) => queue.enqueue(run, { ...opts, owner: userId }), size: () => queue.size() };

    const validationStore = createValidationStore(paths.validation);
    validationStore.ensure();
    const validationService = createValidationService(validationStore);
    const validationHooks = {
      recordCohortCreated: (cohort) => validationService.recordCohortCreated(cohort),
      recordCohortFrozen: (cohortId, frozenAt) => validationService.recordCohortFrozen(cohortId, frozenAt),
    };

    const gamesStore = createGamesStore(paths.games, {
      projectRoot: ROOT,
      userDataRoot: paths.userDataRoot,
      coachingPolicy: isLocal ? LEGACY_COACHING_POLICY : PILOT_COACHING_POLICY_ID,
      seedChessComUsernames: isLocal ? undefined : [],
    });
    gamesStore.ensure();

    let handleTransfer = null;
    if (isLocal) {
      const transferStore = createStore(paths.transfer);
      transferStore.ensure();
      handleTransfer = createTransferRouter({
        store: transferStore,
        fixturesDir: path.join(ROOT, "fixtures/chesscom"),
        enginePath: ENGINE_PATH,
        username: gamesStore.readIdentity().chessComUsernames[0] ?? "",
        validation: validationHooks,
      });
    }

    const patternService = createPatternService({
      store: createPatternStore(paths.patterns),
      gamesStore,
      evaluate,
      analyzerSignature: () => (engineAvailable && engine ? `${engine.engineVersion}:${engine.engineSha256}:eval-pipeline-v0.2.2` : null),
      pedagogicalCoach: createOpenAIPedagogicalCoach(),
    });
    const onGameImported = (game) => validationService.recordGameImported(game);
    const handlePatterns = createPatternRouter(patternService);
    const handleGames = createGamesRouter({ store: gamesStore, onGameImported });
    const handleScoresheet = createScoresheetRouter({ gamesStore });
    const handleDefense = createDefenseRouter({ datasetFile: DEFENSE_FILE, evaluate });

    const sparringStore = createSparringStore(paths.sparring);
    sparringStore.ensure();
    let sparringService = null;
    const handleSparring = createSparringRouter(() => {
      sparringService ??= createSparringService({
        store: sparringStore, engine, engineAvailable, queue: ownedQueue, evaluate,
        defenseDatasetFile: DEFENSE_FILE, cacheRoot: sparringStore.dirs.cache, validation: validationService,
      });
      return sparringService;
    });

    const coachStore = createCoachStore(paths.coachRoot);
    coachStore.ensure();
    const coachService = createCoachService(coachStore, {
      validation: validationService,
      evaluateMove: (body) => evaluate(body, AbortSignal.timeout(JOB_TIMEOUT_MS)),
    });
    const trainingPlan = createTrainingPlanService({ patterns: patternService, coach: coachService, store: coachStore });
    const handleCoach = createCoachRouter(() => coachService, { trainingPlan });

    const importService = createImportService(gamesStore, { onGameImported });
    async function syncRecentGames() {
      const identity = gamesStore.readIdentity();
      const month = new Date().toISOString().slice(0, 7);
      const jobs = [];
      for (const username of identity.chessComUsernames ?? []) {
        try { jobs.push({ source: "chess_com", username, status: (await importService.importChessCom({ username, from: month, to: month })).status }); }
        catch (error) { jobs.push({ source: "chess_com", username, status: "failed", error: String(error.message ?? error).slice(0, 80) }); }
      }
      for (const username of identity.lichessUsernames ?? []) {
        try { jobs.push({ source: "lichess", username, status: (await importService.importLichess({ username, from: `${month}-01` })).status }); }
        catch (error) { jobs.push({ source: "lichess", username, status: "failed", error: String(error.message ?? error).slice(0, 80) }); }
      }
      return jobs;
    }

    /** Recent games imported at onboarding: the last 90 days from every linked account. */
    const ONBOARDING_DAYS = 90;
    function startOnboardingImport() {
      const identity = gamesStore.readIdentity();
      const from = new Date(Date.now() - ONBOARDING_DAYS * 86_400_000).toISOString().slice(0, 10);
      const started = [];
      for (const username of identity.chessComUsernames ?? []) {
        const job = gamesStore.createJob("chess_com", { username, from, to: null });
        started.push({ job, run: importService.importChessCom({ username, from }, job) });
      }
      for (const username of identity.lichessUsernames ?? []) {
        const job = gamesStore.createJob("lichess", { username, from, to: null });
        started.push({ job, run: importService.importLichess({ username, from }, job) });
      }
      gamesStore.markOnboarded();
      Promise.allSettled(started.map((s) => s.run)).then(() => patternService.schedule());
      return { jobIds: started.map((s) => s.job.id), from };
    }

    function ratingRange() {
      const identity = gamesStore.readIdentity();
      return identity.approxRating ? ratingRangeAround(identity.approxRating) : DEFAULT_RATING_RANGE;
    }
    const explain = {
      explain: (args) => explainService.explain({ ...args, ratingRange: ratingRange() }),
      status: () => explainService.status(),
    };

    const dailyService = createDailyService({
      store: createDailyStore(paths.daily),
      patterns: patternService,
      puzzleBankFile,
      evaluate: (body) => evaluate(body, AbortSignal.timeout(JOB_TIMEOUT_MS)),
      explain,
      syncRecent: syncRecentGames,
    });
    const handleDaily = createDailyRouter(dailyService);

    if (engineAvailable) patternService.schedule();

    return {
      userId, paths, gamesStore, patternService, dailyService, importService, validationService, startOnboardingImport, ratingRange,
      handlers: { handleTransfer, handleScoresheet, handleGames, handleDaily, handlePatterns, handleDefense, handleSparring, handleValidation: createValidationRouter(() => validationService), handleCoach },
    };
  }

  function getUserContext(userId) {
    if (!isValidUserId(userId)) throw new Error("invalid_user");
    let ctx = contexts.get(userId);
    if (!ctx) {
      ctx = buildContext(userId);
      contexts.set(userId, ctx);
    }
    return ctx;
  }

  /** The user behind a request, or null. Local mode always answers `local`. */
  function requestUser(req) {
    if (mode === "local") return { id: LOCAL_USER_ID, displayName: "Local" };
    const value = parseCookies(req.headers.cookie)[SESSION_COOKIE];
    const userId = verifySessionValue(SESSION_SECRET, value);
    if (!userId) return null;
    const user = registry.get(userId);
    return user && !user.disabled ? user : null;
  }

  async function routeApi(req, res, ctx) {
    const url = req.url;
    const h = ctx.handlers;
    if (url.startsWith("/api/transfer")) {
      if (!h.handleTransfer) { json(res, 404, { ok: false, error: "transfer_local_only" }); return true; }
      if (await h.handleTransfer(req, res)) return true;
    }
    if (url.startsWith("/api/import/scoresheet")) {
      if (await h.handleScoresheet(req, res)) {
        if (req.method === "POST" && res.statusCode < 400) ctx.patternService.schedule();
        return true;
      }
    }
    if (url.startsWith("/api/import") || url.startsWith("/api/games") || url.startsWith("/api/player-identity")) {
      if (await h.handleGames(req, res)) {
        if (["POST", "PATCH", "DELETE"].includes(req.method) && res.statusCode < 400) ctx.patternService.schedule();
        return true;
      }
    }
    if (url === "/api/onboarding/import" && req.method === "POST") {
      json(res, 202, ctx.startOnboardingImport());
      return true;
    }
    if (url.startsWith("/api/daily") && (await h.handleDaily(req, res))) return true;
    if (url.startsWith("/api/patterns") && (await h.handlePatterns(req, res))) return true;
    if (url.startsWith("/api/defense") && (await h.handleDefense(req, res))) return true;
    if (url.startsWith("/api/sparring") && (await h.handleSparring(req, res))) return true;
    if (url.startsWith("/api/validation") && (await h.handleValidation(req, res))) return true;
    if (url.startsWith("/api/coach") && (await h.handleCoach(req, res))) return true;

    if (url === "/api/evaluate" && req.method === "POST") {
      const abort = new AbortController();
      req.on("aborted", () => abort.abort());
      res.on("close", () => { if (!res.writableEnded) abort.abort(); });
      const chunks = [];
      for await (const c of req) chunks.push(c);
      let body = {};
      try { body = JSON.parse(Buffer.concat(chunks).toString("utf8")); } catch { json(res, 400, { ok: false, error: "invalid json" }); return true; }
      json(res, 200, await handleEvaluate(body, abort.signal, ctx.userId));
      return true;
    }
    return false;
  }

  async function handler(req, res) {
    const pathname = (req.url ?? "/").split("?")[0];
    if (mode === "local") {
      res.setHeader("Access-Control-Allow-Origin", "*");
      res.setHeader("Access-Control-Allow-Methods", "GET, POST, PATCH, DELETE, OPTIONS");
      res.setHeader("Access-Control-Allow-Headers", "Content-Type");
      if (req.method === "OPTIONS") { res.writeHead(204); res.end(); return; }
    }

    if (pathname === "/health" && req.method === "GET") {
      const base = { ok: true, mode, engineAvailable, queueSize: queue.size() };
      json(res, 200, mode === "local" ? { ...base, enginePath: ENGINE_PATH, metrics: metrics.snapshot(), cacheDir: CACHE_DIR } : base);
      return;
    }

    const join = pathname.match(/^\/join\/([A-Za-z0-9_-]{16,128})$/);
    if (join && req.method === "GET") {
      if (mode === "local") { res.writeHead(302, { Location: "/" }); res.end(); return; }
      const user = registry.findByToken(join[1]);
      if (!user) { res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" }); res.end("Invitation link is invalid or disabled."); return; }
      res.writeHead(302, {
        Location: "/",
        "Set-Cookie": sessionCookieHeader(createSessionValue(SESSION_SECRET, user.id), { secure: SECURE_COOKIE }),
        "Cache-Control": "no-store",
        "Referrer-Policy": "no-referrer",
      });
      res.end();
      return;
    }

    if (pathname.startsWith("/api/")) {
      const user = requestUser(req);
      if (!user) { json(res, 401, { ok: false, error: "unauthorized" }); return; }
      if (pathname === "/api/session" && req.method === "GET") {
        json(res, 200, { userId: user.id, displayName: user.displayName, mode, isAdmin: Boolean(ADMIN_USER_ID && user.id === ADMIN_USER_ID) });
        return;
      }
      if (pathname === "/api/logout" && req.method === "POST") {
        json(res, 200, { ok: true }, { "Set-Cookie": `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${SECURE_COOKIE ? "; Secure" : ""}` });
        return;
      }
      const ctx = getUserContext(user.id);
      if (await routeApi(req, res, ctx)) return;
    }

    json(res, 404, { ok: false, error: "not found" });
  }

  const server = http.createServer((req, res) => {
    handler(req, res).catch((error) => {
      log.error?.(error);
      if (!res.headersSent) json(res, 500, { ok: false, error: "internal_error" });
      else res.end();
    });
  });

  async function boot() {
    if (startEngine) {
      engine = new StockfishEngine(ENGINE_PATH);
      try {
        await engine.start();
        engineAvailable = true;
        log.log?.(`Stockfish ready: ${engine.engineVersion} (${ENGINE_PATH})`);
      } catch (err) {
        engineAvailable = false;
        log.warn?.(`Stockfish not available (${ENGINE_PATH}): ${err.message}. Evaluations → unverified.`);
      }
    }
    // Local mode keeps the old behaviour of analysing at boot; pilot contexts open (and analyse) on first request.
    if (mode === "local") getUserContext(LOCAL_USER_ID);
    for (const ctx of contexts.values()) if (engineAvailable) ctx.patternService.schedule();
  }

  async function shutdown() {
    for (const ctx of contexts.values()) ctx.patternService.cancel();
    await engine?.stop();
    await new Promise((resolve) => server.close(() => resolve()));
  }

  return { mode, server, handler, boot, shutdown, getUserContext, registry, queue, dataRoot: DATA_ROOT };
}
