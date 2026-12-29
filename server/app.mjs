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
import { createReadStream, existsSync, rmSync, statSync } from "node:fs";
import path from "node:path";
import { Chess } from "chess.js";
import { EnginePool, defaultPoolSize } from "./engine-pool.mjs";
import { EvalCache, sanitizeCacheDir } from "./cache.js";
import { EvalMetrics } from "./metrics.js";
import { EvaluationQueue } from "./queue.js";
import { runEvaluation } from "./evaluator.mjs";
import { gameLevel, playerLevel } from "../shared/coach/level.js";
import { BUDGET_SHALLOW, EVAL_PIPELINE_VERSION } from "../shared/evaluation/budgets.js";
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
import { createClaudePedagogicalCoach } from "./patterns/pedagogical-coach.mjs";
import { createCoachService } from "./coach/service.mjs";
import { createCoachRouter } from "./coach/routes.mjs";
import { PATTERNS } from "../shared/patterns/catalog.js";
import { createDailyStore } from "./daily/store.mjs";
import { createDailyService } from "./daily/service.mjs";
import { createDailyRouter } from "./daily/routes.mjs";
import { createOpeningsService, createOpeningsStore } from "./openings/service.mjs";
import { createOpeningsRouter } from "./openings/routes.mjs";
import { createContextsService } from "./contexts/service.mjs";
import { createContextsRouter } from "./contexts/routes.mjs";
import { createStrategyService } from "./strategy/service.mjs";
import { createStrategyRouter } from "./strategy/routes.mjs";
import { createCalcService } from "./calculation/service.mjs";
import { createCalcRouter } from "./calculation/routes.mjs";
import { createAnnotationService } from "./annotation/service.mjs";
import { createAnnotationRouter } from "./annotation/routes.mjs";
import { createExamService } from "./exam/service.mjs";
import { createExamRouter } from "./exam/routes.mjs";
import { createLessonService } from "./lessons/service.mjs";
import { oppositionLesson } from "./lessons/opposition.mjs";
import { createMaterialLesson } from "./lessons/material.mjs";
import { createLessonRouter } from "./lessons/routes.mjs";
import { createSeenRegister } from "./positions/seen.mjs";
import { createPositionsRouter } from "./positions/routes.mjs";
import { createCycleService } from "./cycle/service.mjs";
import { createCycleRouter } from "./cycle/routes.mjs";
import { createExplainService, DEFAULT_RATING_RANGE, ratingRangeAround } from "./explain/service.mjs";
import { createImportService } from "./games/import-service.mjs";
import { createUserRegistry, LOCAL_USER_ID, isValidUserId } from "./auth/users.mjs";
import { randomUUID } from "node:crypto";
import { createEventLog, recentProblemReports, summarizeEvents } from "./events.mjs";
import { renderInvitationLink, renderPilotAdmin } from "./admin/pilot.mjs";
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

export function createApp({ root, env = process.env, startEngine = true, log = console, explainService: injectedExplain = null, pedagogicalCoach: injectedPedagogicalCoach = null, importDeps = {} } = {}) {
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
  const POOL_SIZE = defaultPoolSize(env);
  const SESSION_SECRET = env.SESSION_SECRET ?? "";
  const ADMIN_USER_ID = env.ADMIN_USER_ID ?? null;
  const SECURE_COOKIE = env.COOKIE_SECURE !== "0";
  const DEFENSE_FILE = path.join(DATA_ROOT, "defense/defense-lab-v1.json");
  const LLM_DAILY_LIMIT = Number(env.MOVE_MIRROR_LLM_DAILY_LIMIT ?? 60);
  const SYNC_WINDOW_DAYS = 7;
  // Automatic sync of new games: on by default in the pilot (every 24 h), off locally. 0 turns it off.
  const AUTO_SYNC_HOURS = Number(env.MOVE_MIRROR_AUTO_SYNC_HOURS ?? (mode === "pilot" ? 24 : 0));
  const STATIC_DIR = path.resolve(ROOT, env.STATIC_DIR ?? "dist");
  const SERVE_STATIC = env.SERVE_STATIC ? env.SERVE_STATIC === "1" : env.NODE_ENV === "production";

  if (mode === "pilot" && SESSION_SECRET.length < 32) {
    throw new Error("SESSION_SECRET (>= 32 chars) is required when MOVE_MIRROR_MODE=pilot");
  }

  // One Stockfish process per worker (1 thread each); the queue hands each job its own engine.
  const engine = startEngine ? new EnginePool(ENGINE_PATH, POOL_SIZE) : null;
  let engineAvailable = false;
  const cache = new EvalCache(CACHE_DIR);
  const metrics = new EvalMetrics(METRICS_FILE);
  const queue = new EvaluationQueue({
    maxQueue: MAX_QUEUE, jobTimeoutMs: JOB_TIMEOUT_MS, maxPerOwner: MAX_PER_USER,
    workers: engine ? engine.engines : Array(POOL_SIZE).fill(null),
  });
  sanitizeCacheDir(CACHE_DIR);

  const registry = createUserRegistry(path.join(DATA_ROOT, "users.json"));
  const explainService = injectedExplain ?? createExplainService({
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
      evalCriterionVersion: "engine-validated-v2", evalPipelineVersion: EVAL_PIPELINE_VERSION,
      nodesUsed: 0, cacheHit: false, error, ...extra,
    };
  }

  function illegalPayload() {
    return {
      ok: true, status: "illegal", verified: true, cpLoss: null, best: null, played: null,
      opponentReplyUci: null, opponentReplySan: null, engineVersion: null, engineSha256: null,
      evalBudgetId: BUDGET_SHALLOW.id, evalInitialBudgetId: BUDGET_SHALLOW.id, evalFinalBudgetId: BUDGET_SHALLOW.id,
      evalEscalated: false, evalEscalationReason: null, evalInitialStatus: "illegal", evalFinalStatus: "illegal",
      evalCriterionVersion: "engine-validated-v2", evalPipelineVersion: EVAL_PIPELINE_VERSION,
      nodesUsed: 0, cacheHit: false, error: null,
    };
  }

  async function handleEvaluate(body, signal, owner = LOCAL_USER_ID, { priority = "normal", deepStrategic = false } = {}) {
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
        ({ signal: jobSignal, worker }) => engine.run(worker, (one) =>
          runEvaluation({ fen, playedUci: uci, referenceBestUci: referenceBestUci ?? null, engine: one, cache, metrics, signal: jobSignal, deepStrategic })),
        { signal, owner, priority },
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
        events: path.join(DATA_ROOT, "events.jsonl"),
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
      events: path.join(base, "events.jsonl"),
      base,
    };
  }

  /** @type {Map<string, ReturnType<typeof buildContext>>} */
  const contexts = new Map();

  const daysAgo = (days) => new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);

  function buildContext(userId) {
    const paths = userPaths(userId);
    const isLocal = userId === LOCAL_USER_ID;
    const evaluate = (body, signal, opts) => handleEvaluate(body, signal, userId, opts);
    const events = createEventLog(paths.events);
    const record = (type, data) => { try { events.append(type, data); } catch (error) { log.warn?.(`event ${type} not recorded: ${error.message}`); } };
    const trackImport = (source, run, extra = {}) => Promise.resolve(run).then((job) => {
      record("import_finished", { source, status: job?.status ?? "unknown", newGames: job?.summary?.newCanonicalGames ?? 0, ...extra });
      return job;
    });
    const ownedQueue = {
      enqueue: (run, opts = {}) => queue.enqueue(
        (ctx) => (engine && ctx.worker ? engine.run(ctx.worker, () => run(ctx)) : run(ctx)),
        { ...opts, owner: userId },
      ),
      size: () => queue.size(),
    };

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

    // The pedagogical coach shares the daily LLM cap and the usage log with every other explanation.
    function cappedPedagogicalCoach(coach) {
      return {
        status: () => coach.status(),
        async generate(packet, options = {}) {
          if (events.llmCallsToday() >= LLM_DAILY_LIMIT) throw new Error("coach_llm_daily_limit");
          const explanationId = randomUUID();
          try {
            const result = await coach.generate(packet, { ...options, ratingRange: ratingRange() });
            record("explanation_shown", { explanationId, kind: "pedagogy", status: "ok", model: result.meta?.model ?? null, apiCall: true,
              inputTokens: result.meta?.usage?.inputTokens ?? 0, outputTokens: result.meta?.usage?.outputTokens ?? 0 });
            return result;
          } catch (error) {
            const meta = error?.meta;
            record("explanation_shown", { explanationId, kind: "pedagogy", status: "failed", model: meta?.model ?? null, apiCall: Boolean(meta),
              inputTokens: meta?.usage?.inputTokens ?? 0, outputTokens: meta?.usage?.outputTokens ?? 0 });
            throw error;
          }
        },
      };
    }

    const dailyStore = createDailyStore(paths.daily);
    const patternStore = createPatternStore(paths.patterns);
    const sparringStore = createSparringStore(paths.sparring);
    sparringStore.ensure();
    // One register of positions seen, shared by every training mode (server/positions/seen.mjs).
    const seen = createSeenRegister({
      store: dailyStore,
      patternExposures: () => patternStore.read().exposures ?? [],
      sparringSessions: () => sparringStore.listSessions(),
    });
    const patternService = createPatternService({
      store: patternStore,
      recentPositions: () => seen.recent(),
      gamesStore,
      evaluate,
      analyzerSignature: () => (engineAvailable && engine ? `${engine.engineVersion}:${engine.engineSha256}:${EVAL_PIPELINE_VERSION}` : null),
      pedagogicalCoach: cappedPedagogicalCoach(injectedPedagogicalCoach ?? createClaudePedagogicalCoach({ enabled: env.MOVE_MIRROR_LLM !== "off" && env.COACH_LLM_ENABLED !== "false" && explainService.status() !== "disabled" })),
    });
    const openingsService = createOpeningsService({
      store: createOpeningsStore(path.join(paths.base, "openings")),
      patterns: patternService,
      evaluate,
      analyzerSignature: () => (engineAvailable && engine ? `${engine.engineVersion}:${engine.engineSha256}:${EVAL_PIPELINE_VERSION}` : null),
    });
    const handleOpenings = createOpeningsRouter(openingsService);
    const contextsService = createContextsService({ patterns: patternService, readRawPgns: (game) => gamesStore.readRawPgns(game) });
    const handleContexts = createContextsRouter(contextsService);
    const onGameImported = (game) => validationService.recordGameImported(game);
    const handlePatterns = createPatternRouter(patternService);
    const handleGames = createGamesRouter({ store: gamesStore, onGameImported });
    const handleScoresheet = createScoresheetRouter({ gamesStore });
    const handleDefense = createDefenseRouter({ datasetFile: DEFENSE_FILE, evaluate, seen });

    let sparringService = null;
    const handleSparring = createSparringRouter(() => {
      sparringService ??= createSparringService({
        store: sparringStore, engine, engineAvailable, queue: ownedQueue, evaluate,
        defenseDatasetFile: DEFENSE_FILE, cacheRoot: sparringStore.dirs.cache, validation: validationService,
        recurrentPatterns: () => patternService.summary().patterns,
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

    const importService = createImportService(gamesStore, { ...importDeps, onGameImported });
    /**
     * New games since the last week, from every linked account. A 7-day window (not "this month") so a sync on
     * the 1st still picks up the end of the previous month; duplicates are skipped by the import service.
     */
    async function syncRecentGames({ trigger = "manual" } = {}) {
      const identity = gamesStore.readIdentity();
      const from = daysAgo(SYNC_WINDOW_DAYS);
      const jobs = [];
      // Automatic runs are marked so they do not count as the user being active.
      const auto = trigger === "auto" ? { auto: true } : {};
      const run = async (source, username, start) => {
        try {
          const job = await trackImport(source, start({ username, from }), auto);
          jobs.push({ source, username, status: job.status, newGames: job.summary?.newCanonicalGames ?? 0 });
        } catch (error) {
          record("import_finished", { source, status: "failed", newGames: 0, ...auto });
          jobs.push({ source, username, status: "failed", newGames: 0, error: String(error.message ?? error).slice(0, 80) });
        }
      };
      for (const username of identity.chessComUsernames ?? []) await run("chess_com", username, (input) => importService.importChessCom(input));
      for (const username of identity.lichessUsernames ?? []) await run("lichess", username, (input) => importService.importLichess(input));
      record("games_synced", {
        trigger, ...auto, accounts: jobs.length,
        newGames: jobs.reduce((n, job) => n + job.newGames, 0),
        failed: jobs.filter((job) => job.status === "failed").length,
      });
      return jobs;
    }
    const lastSyncAt = () => events.read().filter((e) => e.type === "games_synced").at(-1)?.at ?? null;

    /**
     * Onboarding import in two steps. First a quick one (the last 30 days, at most 50 games per account), analysed
     * at once so the user can start /daily within minutes. Then the rest of the last 90 days in the background;
     * duplicates are skipped, and the older games are analysed in the queue's low-priority lane.
     */
    const ONBOARDING_QUICK_DAYS = 30;
    const ONBOARDING_QUICK_MAX_GAMES = 50;
    const ONBOARDING_FULL_DAYS = 90;
    function importAll(from, maxGames) {
      const identity = gamesStore.readIdentity();
      const started = [];
      for (const username of identity.chessComUsernames ?? []) {
        const job = gamesStore.createJob("chess_com", { username, from, to: null, maxGames: maxGames ?? null });
        started.push({ job, run: trackImport("chess_com", importService.importChessCom({ username, from, maxGames }, job)) });
      }
      for (const username of identity.lichessUsernames ?? []) {
        const job = gamesStore.createJob("lichess", { username, from, to: null, maxGames: maxGames ?? null });
        started.push({ job, run: trackImport("lichess", importService.importLichess({ username, from, maxGames }, job)) });
      }
      return started;
    }
    function startOnboardingImport() {
      const quick = importAll(daysAgo(ONBOARDING_QUICK_DAYS), ONBOARDING_QUICK_MAX_GAMES);
      gamesStore.markOnboarded();
      const backgroundFrom = daysAgo(ONBOARDING_FULL_DAYS);
      onboardingBackground = Promise.allSettled(quick.map((s) => s.run))
        .then(() => {
          patternService.schedule();
          return Promise.allSettled(importAll(backgroundFrom, null).map((s) => s.run));
        })
        .then(() => patternService.schedule());
      return { jobIds: quick.map((s) => s.job.id), from: daysAgo(ONBOARDING_QUICK_DAYS), backgroundFrom, maxGames: ONBOARDING_QUICK_MAX_GAMES };
    }
    let onboardingBackground = Promise.resolve();

    /** The player's level: typed in onboarding, otherwise from their recent rated games (shared/coach/level.js). */
    function levelNow() {
      const games = patternService.personalGames().map((g) => ({ startedAt: g.timing?.startedAt ?? g.provenance?.firstImportedAt, level: gameLevel(g) }));
      return playerLevel(games, gamesStore.readIdentity().approxRating ?? null);
    }
    function ratingRange() {
      const level = levelNow();
      return level ? ratingRangeAround(level) : DEFAULT_RATING_RANGE;
    }
    /** Cache hits are free; anything else counts against the daily per-user cap before reaching Claude. */
    const API_STATUSES = new Set(["ok", "rejected", "refused", "api_error", "rate_limited"]);
    const explain = {
      async explain(args) {
        const full = { ...args, ratingRange: ratingRange() };
        let result = explainService.cached(full);
        if (!result) {
          result = events.llmCallsToday() >= LLM_DAILY_LIMIT
            ? { status: "daily_limit", text: null }
            : await explainService.explain(full);
        }
        const apiCall = !result.cached && API_STATUSES.has(result.status);
        const explanationId = randomUUID();
        record("explanation_shown", {
          explanationId, kind: args.kind ?? null, status: result.cached ? "cached" : result.status,
          model: result.model ?? (apiCall ? explainService.model : null), apiCall,
          inputTokens: result.usage?.inputTokens ?? 0, outputTokens: result.usage?.outputTokens ?? 0,
        });
        const { usage, ...rest } = result;
        return { ...rest, explanationId };
      },
      /** Coach feedback on the player's own analysis: same cache-first rule and daily cap as explanations. */
      async coachThinking(args) {
        const full = { ...args, ratingRange: ratingRange() };
        let result = explainService.cachedThinking(full);
        if (!result) {
          result = events.llmCallsToday() >= LLM_DAILY_LIMIT
            ? { status: "daily_limit", text: null, assessment: null }
            : await explainService.coachThinking(full);
        }
        const apiCall = !result.cached && API_STATUSES.has(result.status);
        const explanationId = randomUUID();
        record("explanation_shown", {
          explanationId, kind: "think-aloud", status: result.cached ? "cached" : result.status,
          model: result.model ?? (apiCall ? explainService.model : null), apiCall,
          inputTokens: result.usage?.inputTokens ?? 0, outputTokens: result.usage?.outputTokens ?? 0,
        });
        const { usage, ...rest } = result;
        return { ...rest, explanationId };
      },
      /** Strategic plan explanations: same cache-first rule and daily cap. */
      async explainStrategy(args) {
        const full = { ...args, ratingRange: ratingRange() };
        let result = explainService.cachedStrategy(full);
        if (!result) {
          result = events.llmCallsToday() >= LLM_DAILY_LIMIT
            ? { status: "daily_limit", text: null }
            : await explainService.explainStrategy(full);
        }
        const apiCall = !result.cached && API_STATUSES.has(result.status);
        const explanationId = randomUUID();
        record("explanation_shown", {
          explanationId, kind: "strategy", status: result.cached ? "cached" : result.status,
          model: result.model ?? (apiCall ? explainService.model : null), apiCall,
          inputTokens: result.usage?.inputTokens ?? 0, outputTokens: result.usage?.outputTokens ?? 0,
        });
        const { usage, ...rest } = result;
        return { ...rest, explanationId };
      },
      /** Socratic "find the plan" feedback: same cache-first rule and daily cap. */
      async coachPlan(args) {
        const full = { ...args, ratingRange: ratingRange() };
        let result = explainService.cachedPlan(full);
        if (!result) {
          result = events.llmCallsToday() >= LLM_DAILY_LIMIT
            ? { status: "daily_limit", text: null, assessment: null }
            : await explainService.coachPlan(full);
        }
        const apiCall = !result.cached && API_STATUSES.has(result.status);
        const explanationId = randomUUID();
        record("explanation_shown", {
          explanationId, kind: "find-plan", status: result.cached ? "cached" : result.status,
          model: result.model ?? (apiCall ? explainService.model : null), apiCall,
          inputTokens: result.usage?.inputTokens ?? 0, outputTokens: result.usage?.outputTokens ?? 0,
        });
        const { usage, ...rest } = result;
        return { ...rest, explanationId };
      },
      /** Coach comment on a "Cálculo serio" tree: same cache-first rule and daily cap. */
      async coachCalc(args) {
        const full = { ...args, ratingRange: ratingRange() };
        let result = explainService.cachedCalc(full);
        if (!result) {
          result = events.llmCallsToday() >= LLM_DAILY_LIMIT
            ? { status: "daily_limit", text: null }
            : await explainService.coachCalc(full);
        }
        const apiCall = !result.cached && API_STATUSES.has(result.status);
        const explanationId = randomUUID();
        record("explanation_shown", {
          explanationId, kind: "calc", status: result.cached ? "cached" : result.status,
          model: result.model ?? (apiCall ? explainService.model : null), apiCall,
          inputTokens: result.usage?.inputTokens ?? 0, outputTokens: result.usage?.outputTokens ?? 0,
        });
        const { usage, ...rest } = result;
        return { ...rest, explanationId };
      },
      /** Coach comment on a whole-game annotation ("Comenta tu partida"): same cache-first rule and daily cap. */
      async coachAnnotation(args) {
        const full = { ...args, ratingRange: ratingRange() };
        let result = explainService.cachedAnnotation(full);
        if (!result) {
          result = events.llmCallsToday() >= LLM_DAILY_LIMIT
            ? { status: "daily_limit", text: null }
            : await explainService.coachAnnotation(full);
        }
        const apiCall = !result.cached && API_STATUSES.has(result.status);
        const explanationId = randomUUID();
        record("explanation_shown", {
          explanationId, kind: "annotation", status: result.cached ? "cached" : result.status,
          model: result.model ?? (apiCall ? explainService.model : null), apiCall,
          inputTokens: result.usage?.inputTokens ?? 0, outputTokens: result.usage?.outputTokens ?? 0,
        });
        const { usage, ...rest } = result;
        return { ...rest, explanationId };
      },
      status: () => explainService.status(),
    };
    const strategyService = createStrategyService({ patterns: patternService, explain });
    const handleStrategy = createStrategyRouter(strategyService);

    // "Cálculo serio" keeps its sessions in the daily store, so the weekly plan and "Hoy" can count them.
    let dailyRef = null;
    let lessonsRef = null;
    const calcService = createCalcService({
      store: dailyStore,
      recentPositions: () => seen.recent(),
      patterns: patternService,
      puzzleRows: () => dailyRef?.bankRows() ?? [],
      puzzleTarget: () => dailyRef?.puzzleTargetNow() ?? null,
      focusPattern: () => dailyRef?.focusPattern() ?? null,
      weeklyTarget: () => dailyRef?.calcTargetNow() ?? null,
      analyse: engineAvailable && engine
        ? (fen, { multiPv, nodes }) => ownedQueue.enqueue((ctx) => (ctx.worker ?? engine).analyseMultiPv(fen, { multiPv, nodes, threads: 1, hashMb: 128, signal: ctx.signal }))
        : null,
      explain,
    });
    const handleCalc = createCalcRouter(calcService);
    // "Comenta tu partida" keeps its annotations in the daily store too: its misses go to the same review queue.
    const annotationService = createAnnotationService({
      store: dailyStore,
      patterns: patternService,
      games: () => dailyRef?.playerGames() ?? [],
      analyse: engineAvailable && engine
        ? (fen, { multiPv, nodes }) => ownedQueue.enqueue((ctx) => (ctx.worker ?? engine).analyseMultiPv(fen, { multiPv, nodes, threads: 1, hashMb: 128, signal: ctx.signal }))
        : null,
      explain,
    });
    const handleAnnotation = createAnnotationRouter(annotationService);

    const dailyService = createDailyService({
      store: dailyStore,
      // The daily session schedules its own reviews: only the other modes keep a new card waiting.
      recentPositions: () => seen.recent({ except: ["daily"] }),
      calcWeek: () => calcService.week(),
      lessons: () => lessonsRef?.overview().lessons ?? [],
      annotations: () => annotationService.submitted(),
      approxRating: () => gamesStore.readIdentity().approxRating ?? null,
      hasOnlineAccount: () => {
        const identity = gamesStore.readIdentity();
        return (identity.chessComUsernames?.length ?? 0) + (identity.lichessUsernames?.length ?? 0) > 0;
      },
      patterns: patternService,
      puzzleBankFile,
      evaluate: (body) => evaluate(body, AbortSignal.timeout(JOB_TIMEOUT_MS)),
      analyse: engineAvailable && engine
        ? (fen, { multiPv, nodes }) => ownedQueue.enqueue((ctx) => (ctx.worker ?? engine).analyseMultiPv(fen, { multiPv, nodes, threads: 1, hashMb: 128, signal: ctx.signal }))
        : null,
      explain,
      patternIds: PATTERNS.map((p) => p.id),
      syncRecent: (options) => syncRecentGames(options),
      lastSyncAt,
      autoSync: AUTO_SYNC_HOURS > 0,
      openingRows: () => openingsService.drillRows(),
      contextRows: () => contextsService.drillRows(),
      strategyRows: () => strategyService.drillRows(),
      strategySummary: () => strategyService.summary(),
    });
    const trackedDaily = {
      ...dailyService,
      startSession(options) {
        const before = dailyService.overview().session?.id ?? null;
        const view = dailyService.startSession(options);
        if (view.id !== before) record("session_started", { sessionId: view.id, items: view.total });
        return view;
      },
      finish(id) {
        const before = dailyService.sessionView(id);
        const view = dailyService.finish(id);
        if (!before.finishedAt) {
          record("session_finished", { sessionId: id, durationMs: Math.min(view.elapsedMs, 3 * 3_600_000), exercises: view.answered, correct: view.correct });
        }
        return view;
      },
      reviewGame(gameId) {
        const view = dailyService.reviewGame(gameId);
        record("review_opened", { gameId, analysed: view.analysed });
        return view;
      },
    };
    dailyRef = dailyService;
    const handleDaily = createDailyRouter(trackedDaily);
    const cycleService = createCycleService({ store: dailyStore, patterns: patternService, daily: dailyService });
    const handleCycle = createCycleRouter(cycleService);
    // "Examen de nivel" keeps its attempts in the daily store too, next to the rest of the training.
    const examService = createExamService({
      store: dailyStore,
      recentPositions: () => seen.recent(),
      puzzleRows: () => dailyService.bankRows(),
      playerLevel: () => dailyService.formatNow().level,
      analyse: engineAvailable && engine
        ? (fen, { multiPv, nodes }) => ownedQueue.enqueue((ctx) => (ctx.worker ?? engine).analyseMultiPv(fen, { multiPv, nodes, threads: 1, hashMb: 128, signal: ctx.signal }))
        : null,
    });
    const handleExam = createExamRouter(examService);
    // Complete lessons, also kept in the daily store. Results come from an exact solver or from positions checked beforehand.
    const lessonService = createLessonService({
      store: dailyStore, record,
      lessons: [createMaterialLesson({
        ownRows: () => patternService.decisionRows(), recent: () => seen.recent(),
        analyse: engineAvailable && engine
          ? (fen, { multiPv, nodes }) => ownedQueue.enqueue((ctx) => (ctx.worker ?? engine).analyseMultiPv(fen, { multiPv, nodes, threads: 1, hashMb: 128, signal: ctx.signal }))
          : null,
      }), oppositionLesson],
    });
    lessonsRef = lessonService;
    const handleLessons = createLessonRouter(lessonService);

    if (engineAvailable) patternService.schedule();

    return {
      userId, paths, gamesStore, patternService, openingsService, dailyService, importService, validationService, startOnboardingImport, onboardingDone: () => onboardingBackground, lastSyncAt, ratingRange, events, record, explain,
      handlers: { handleTransfer, handleScoresheet, handleGames, handleDaily, handleCycle, handleCalc, handleAnnotation, handleExam, handleLessons, handleOpenings, handleContexts, handleStrategy, handlePatterns, handleDefense, handlePositions: createPositionsRouter(seen), handleSparring, handleValidation: createValidationRouter(() => validationService), handleCoach },
    };
  }

  /** Deletes a pilot user and everything under data/users/<id>. Backups age out on their own rotation. */
  function deleteUser(userId) {
    if (!isValidUserId(userId) || userId === LOCAL_USER_ID) throw new Error("invalid_user");
    registry.remove(userId);
    const ctx = contexts.get(userId);
    if (ctx) { ctx.patternService.cancel(); ctx.openingsService.cancel(); contexts.delete(userId); }
    rmSync(path.join(DATA_ROOT, "users", userId), { recursive: true, force: true });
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
    if (url === "/api/feedback/explanation" && req.method === "POST") {
      const input = await readJsonBody(req, 2048);
      const id = String(input?.explanationId ?? "");
      if (!/^[0-9a-f-]{36}$/.test(id) || typeof input.helpful !== "boolean") { json(res, 400, { ok: false, error: "invalid_request" }); return true; }
      const comment = typeof input.comment === "string" ? input.comment.replace(/\s+/g, " ").trim().slice(0, 200) : "";
      ctx.record("explanation_feedback", { explanationId: id, helpful: input.helpful, ...(comment ? { comment } : {}) });
      json(res, 201, { ok: true });
      return true;
    }
    if (url === "/api/feedback/problem" && req.method === "POST") {
      const input = await readJsonBody(req, 4096);
      const text = typeof input?.text === "string" ? input.text.trim().slice(0, 1000) : "";
      const page = typeof input?.page === "string" && /^\/[\w\-/]{0,120}$/.test(input.page) ? input.page : null;
      if (!text) { json(res, 400, { ok: false, error: "invalid_request" }); return true; }
      ctx.record("problem_reported", { text, page });
      json(res, 201, { ok: true });
      return true;
    }
    if (url.startsWith("/api/daily") && (await h.handleDaily(req, res))) return true;
    if (url.startsWith("/api/patterns") && (await h.handlePatterns(req, res))) return true;
    if (url.startsWith("/api/openings") && (await h.handleOpenings(req, res))) return true;
    if (url.startsWith("/api/contexts") && (await h.handleContexts(req, res))) return true;
    if (url.startsWith("/api/strategy") && (await h.handleStrategy(req, res))) return true;
    if (url.startsWith("/api/calc") && (await h.handleCalc(req, res))) return true;
    if (url.startsWith("/api/annotate") && (await h.handleAnnotation(req, res))) return true;
    if (url.startsWith("/api/cycle") && (await h.handleCycle(req, res))) return true;
    if (url.startsWith("/api/lessons") && (await h.handleLessons(req, res))) return true;
    if (url.startsWith("/api/exam") && (await h.handleExam(req, res))) return true;
    if (url.startsWith("/api/positions") && (await h.handlePositions(req, res))) return true;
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

  async function readJsonBody(req, limit) {
    const chunks = []; let size = 0;
    for await (const chunk of req) { size += chunk.length; if (size > limit) return null; chunks.push(chunk); }
    try { return JSON.parse(Buffer.concat(chunks).toString("utf8") || "{}"); } catch { return null; }
  }

  async function readFormBody(req, limit) {
    const chunks = []; let size = 0;
    for await (const chunk of req) { size += chunk.length; if (size > limit) return null; chunks.push(chunk); }
    return new URLSearchParams(Buffer.concat(chunks).toString("utf8"));
  }

  /** Admin forms: refuse POSTs whose Origin (or Referer) is another site. SameSite=Lax already withholds the cookie. */
  function sameOrigin(req) {
    // Browsers send Sec-Fetch-Site whatever the Referrer-Policy; trust it first.
    const site = req.headers["sec-fetch-site"];
    if (site) return site === "same-origin" || site === "none";
    // Under Referrer-Policy no-referrer a same-site form POST carries `Origin: null` and no Referer.
    const origin = req.headers.origin && req.headers.origin !== "null" ? req.headers.origin : null;
    const source = origin ?? req.headers.referer;
    if (!source) return true; // SameSite=Lax already keeps the cookie off cross-site POSTs
    try { return new URL(source).host === req.headers.host; } catch { return false; }
  }

  /** Base URL for invitation links: PUBLIC_URL when set (compose sets it), else the request's own host. */
  function publicBase(req) {
    if (env.PUBLIC_URL) return env.PUBLIC_URL.replace(/\/$/, "");
    const proto = req.headers["x-forwarded-proto"] ?? (SECURE_COOKIE ? "https" : "http");
    return `${proto}://${req.headers.host}`;
  }

  function isAdmin(user) {
    return Boolean(user && (ADMIN_USER_ID ? user.id === ADMIN_USER_ID : mode === "local"));
  }

  function pilotReport(nowMs = Date.now()) {
    const ids = mode === "local" ? [LOCAL_USER_ID, ...registry.list().map((u) => u.id)] : registry.list().map((u) => u.id);
    const displayNameOf = (id) => registry.get(id)?.displayName ?? "Local";
    return {
      autoSyncHours: AUTO_SYNC_HOURS,
      problemReports: recentProblemReports(ids.map((id) => ({ id, displayName: displayNameOf(id), events: getUserContext(id).events.read() })), { nowMs }),
      generatedAt: new Date(nowMs).toISOString(),
      llmDailyLimit: LLM_DAILY_LIMIT,
      authorizedUsers: registry.list().map(({ id, displayName, note, disabled, createdAt }) => ({ id, displayName, note: note ?? null, disabled: Boolean(disabled), createdAt })),
      users: ids.map((id) => {
        const meta = registry.get(id) ?? { id, displayName: "Local", disabled: false };
        const ctx = getUserContext(id);
        const weeks = (() => { try { return ctx.dailyService.weekly().weeks; } catch { return []; } })();
        const lastWeek = [...weeks].reverse().find((w) => w.decisions > 0) ?? null;
        return {
          id, displayName: meta.displayName, disabled: Boolean(meta.disabled),
          ...summarizeEvents(ctx.events.read(), { nowMs }),
          pieceLossPer100: lastWeek?.pieceLossPer100 ?? null,
          pieceLossWeek: lastWeek?.week ?? null,
          llmCallsToday: ctx.events.llmCallsToday(),
        };
      }),
    };
  }

  const MIME = {
    ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8",
    ".json": "application/json", ".svg": "image/svg+xml", ".png": "image/png", ".jpg": "image/jpeg", ".ico": "image/x-icon",
    ".woff2": "font/woff2", ".wasm": "application/wasm", ".mjs": "text/javascript; charset=utf-8", ".txt": "text/plain; charset=utf-8",
    ".webmanifest": "application/manifest+json",
  };

  /** Vite build in the same process: real files first, then index.html for client routes. */
  function serveStatic(req, res, pathname) {
    if (!SERVE_STATIC || !["GET", "HEAD"].includes(req.method)) return false;
    let decoded;
    try { decoded = decodeURIComponent(pathname); } catch { return false; }
    const candidate = path.resolve(STATIC_DIR, "." + decoded);
    const inside = candidate === STATIC_DIR || candidate.startsWith(STATIC_DIR + path.sep);
    let file = inside && existsSync(candidate) && statSync(candidate).isFile() ? candidate : null;
    if (!file) {
      if (path.extname(decoded)) return false; // missing asset: 404, not the app shell
      file = path.join(STATIC_DIR, "index.html");
      if (!existsSync(file)) return false;
    }
    const immutable = file.includes(`${path.sep}assets${path.sep}`);
    res.writeHead(200, {
      "Content-Type": MIME[path.extname(file)] ?? "application/octet-stream",
      "Cache-Control": immutable ? "public, max-age=31536000, immutable" : "no-cache",
      "X-Content-Type-Options": "nosniff",
    });
    if (req.method === "HEAD") { res.end(); return true; }
    createReadStream(file).pipe(res);
    return true;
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
      const base = { ok: true, mode, engineAvailable, engines: queue.concurrency, queueSize: queue.size() };
      // `?strict=1` is for uptime monitors: 503 when Stockfish is down, so "up" means the app can actually coach.
      const strict = new URL(req.url ?? "/", "http://x").searchParams.get("strict") === "1";
      const status = strict && !engineAvailable ? 503 : 200;
      json(res, status, mode === "local" ? { ...base, enginePath: ENGINE_PATH, metrics: metrics.snapshot(), cacheDir: CACHE_DIR } : base);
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

    const userMatch = pathname.match(/^\/admin\/pilot\/users\/([a-z0-9-]{1,40})\/(enable|disable|link|delete)$/);
    const userAction = pathname === "/admin/pilot/users" ? { id: null, what: "add" }
      : userMatch ? { id: userMatch[1], what: userMatch[2] } : null;
    if (userAction && req.method === "POST") {
      const user = requestUser(req);
      if (!isAdmin(user)) { res.writeHead(user ? 403 : 401, { "Content-Type": "text/plain; charset=utf-8" }); res.end("Forbidden"); return; }
      if (!sameOrigin(req)) { res.writeHead(403, { "Content-Type": "text/plain; charset=utf-8" }); res.end("Cross-site request refused"); return; }
      const form = await readFormBody(req, 4096);
      try {
        if (userAction.what === "add" || userAction.what === "link") {
          const created = userAction.what === "add"
            ? registry.add({ displayName: form?.get("name"), note: form?.get("note") })
            : registry.rotateToken(userAction.id);
          res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" });
          res.end(renderInvitationLink({ user: created.user, link: `${publicBase(req)}/join/${created.token}`, rotated: userAction.what === "link" }));
          return;
        }
        if (userAction.what === "delete") {
          // Typing the id is the confirmation; the admin cannot delete themselves.
          if (form?.get("confirm") !== userAction.id) throw new Error("type the user id to confirm");
          if (userAction.id === user.id) throw new Error("you cannot delete your own user");
          deleteUser(userAction.id);
        } else {
          registry.setDisabled(userAction.id, userAction.what === "disable");
        }
      } catch (error) {
        res.writeHead(400, { "Content-Type": "text/plain; charset=utf-8" }); res.end(`Error: ${error.message}`); return;
      }
      res.writeHead(303, { Location: "/admin/pilot#users" }); res.end();
      return;
    }

    if (pathname === "/admin/pilot" && req.method === "GET") {
      const user = requestUser(req);
      if (!isAdmin(user)) { res.writeHead(user ? 403 : 401, { "Content-Type": "text/plain; charset=utf-8" }); res.end("Forbidden"); return; }
      res.writeHead(200, { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" });
      res.end(renderPilotAdmin(pilotReport()));
      return;
    }

    if (pathname.startsWith("/api/")) {
      const user = requestUser(req);
      if (!user) { json(res, 401, { ok: false, error: "unauthorized" }); return; }
      if (pathname === "/api/session" && req.method === "GET") {
        json(res, 200, { userId: user.id, displayName: user.displayName, mode, isAdmin: isAdmin(user) });
        return;
      }
      if (pathname === "/api/logout" && req.method === "POST") {
        json(res, 200, { ok: true }, { "Set-Cookie": `${SESSION_COOKIE}=; Path=/; HttpOnly; SameSite=Lax; Max-Age=0${SECURE_COOKIE ? "; Secure" : ""}` });
        return;
      }
      if (pathname === "/api/admin/pilot" && req.method === "GET") {
        if (!isAdmin(user)) { json(res, 403, { ok: false, error: "forbidden" }); return; }
        json(res, 200, pilotReport());
        return;
      }
      const ctx = getUserContext(user.id);
      if (await routeApi(req, res, ctx)) return;
      json(res, 404, { ok: false, error: "not found" });
      return;
    }

    if (serveStatic(req, res, pathname)) return;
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
      try {
        const { started } = await engine.start();
        engineAvailable = true;
        log.log?.(`Stockfish ready: ${engine.engineVersion} (${ENGINE_PATH}), ${started}/${engine.size} engines`);
      } catch (err) {
        engineAvailable = false;
        log.warn?.(`Stockfish not available (${ENGINE_PATH}): ${err.message}. Evaluations → unverified.`);
      }
    }
    // Local mode keeps the old behaviour of analysing at boot; pilot contexts open (and analyse) on first request.
    if (mode === "local") getUserContext(LOCAL_USER_ID);
    for (const ctx of contexts.values()) if (engineAvailable) ctx.patternService.schedule();
    if (AUTO_SYNC_HOURS > 0) {
      autoSyncTimer = setInterval(() => { void runAutoSync().catch((error) => log.warn?.(`auto sync: ${error.message}`)); }, 3_600_000);
      autoSyncTimer.unref?.();
    }
  }

  /**
   * Brings in new games for every active user whose last sync is older than AUTO_SYNC_HOURS, one user at a time
   * so the Chess.com and Lichess APIs see a slow, polite trickle. Runs hourly from boot; skips users who have not
   * finished onboarding (their onboarding import is still the source of truth).
   */
  let autoSyncRunning = false;
  let autoSyncTimer = null;
  async function runAutoSync(nowMs = Date.now()) {
    if (!AUTO_SYNC_HOURS || autoSyncRunning) return [];
    autoSyncRunning = true;
    const synced = [];
    try {
      const ids = mode === "local" ? [LOCAL_USER_ID] : registry.list().filter((u) => !u.disabled).map((u) => u.id);
      for (const id of ids) {
        const ctx = getUserContext(id);
        const identity = ctx.gamesStore.readIdentity();
        if (id !== LOCAL_USER_ID && !identity.onboardedAt) continue;
        const last = ctx.lastSyncAt() ?? identity.onboardedAt;
        if (last && nowMs - Date.parse(last) < AUTO_SYNC_HOURS * 3_600_000) continue;
        try {
          await ctx.dailyService.sync({ trigger: "auto" });
          synced.push(id);
        } catch (error) {
          log.warn?.(`auto sync for ${id} failed: ${error.message}`);
        }
      }
    } finally {
      autoSyncRunning = false;
    }
    return synced;
  }

  async function shutdown() {
    if (autoSyncTimer) clearInterval(autoSyncTimer);
    for (const ctx of contexts.values()) { ctx.patternService.cancel(); ctx.openingsService.cancel(); }
    await engine?.stop();
    await new Promise((resolve) => server.close(() => resolve()));
  }

  return { mode, server, handler, boot, shutdown, getUserContext, registry, queue, runAutoSync, dataRoot: DATA_ROOT };
}
