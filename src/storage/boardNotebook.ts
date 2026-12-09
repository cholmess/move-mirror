/**
 * Over-the-board notebook: the game being recorded and the games waiting for a signal live on the device, so a game
 * survives a locked screen, a closed tab or a venue with no coverage.
 */

export type ManualResult = "1-0" | "0-1" | "1/2-1/2" | "*";

export type NotebookMetadata = {
  opponentName: string;
  date: string;
  time: string;
  timeControl: string;
  ownRating: string;
  opponentRating: string;
  event: string;
  round: string;
  board: string;
  notes: string;
};

export type NotebookGame = {
  startingFen: string;
  moves: string[];
  cursor: number;
  result: ManualResult;
  playerColor: "white" | "black";
  metadata: NotebookMetadata;
  updatedAt: string;
};

/** The body the manual import endpoint receives. */
export type ManualImportPayload = {
  startingFen: string;
  movesUci: string[];
  result: ManualResult;
  playerColor: "white" | "black";
  draft: boolean;
  metadata: Record<string, string>;
};

export type PendingGame = { id: string; queuedAt: string; payload: ManualImportPayload; error?: string };

type KeyValueStore = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export const CURRENT_GAME_KEY = "movemirror.boardNotebook.current.v1";
export const PENDING_GAMES_KEY = "movemirror.boardNotebook.pending.v1";

function defaultStore(): KeyValueStore | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

function readJson(store: KeyValueStore | null, key: string): unknown {
  if (!store) return null;
  try {
    const raw = store.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function writeJson(store: KeyValueStore | null, key: string, value: unknown) {
  if (!store) return false;
  try {
    store.setItem(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

export function loadCurrentGame(store = defaultStore()): NotebookGame | null {
  const value = readJson(store, CURRENT_GAME_KEY) as Partial<NotebookGame> | null;
  if (!value || typeof value.startingFen !== "string" || !Array.isArray(value.moves) || !value.metadata) return null;
  const moves = value.moves.filter((move): move is string => typeof move === "string" && /^[a-h][1-8][a-h][1-8][qrbn]?$/.test(move));
  const cursor = Number.isInteger(value.cursor) ? Math.min(Math.max(value.cursor as number, 0), moves.length) : moves.length;
  return {
    startingFen: value.startingFen,
    moves,
    cursor,
    result: (["1-0", "0-1", "1/2-1/2", "*"] as const).includes(value.result as ManualResult) ? (value.result as ManualResult) : "*",
    playerColor: value.playerColor === "black" ? "black" : "white",
    metadata: value.metadata as NotebookMetadata,
    updatedAt: typeof value.updatedAt === "string" ? value.updatedAt : new Date().toISOString(),
  };
}

export function saveCurrentGame(game: NotebookGame, store = defaultStore()) {
  return writeJson(store, CURRENT_GAME_KEY, game);
}

export function clearCurrentGame(store = defaultStore()) {
  try {
    store?.removeItem(CURRENT_GAME_KEY);
  } catch {
    /* storage unavailable: nothing to clear */
  }
}

export function loadPendingGames(store = defaultStore()): PendingGame[] {
  const value = readJson(store, PENDING_GAMES_KEY);
  return Array.isArray(value) ? value.filter((item): item is PendingGame => Boolean(item?.id && item?.payload)) : [];
}

export function queuePendingGame(payload: ManualImportPayload, store = defaultStore(), now = new Date()): PendingGame | null {
  const entry: PendingGame = {
    id: `${now.getTime().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    queuedAt: now.toISOString(),
    payload,
  };
  return writeJson(store, PENDING_GAMES_KEY, [...loadPendingGames(store), entry]) ? entry : null;
}

/**
 * A failed fetch (no signal, server unreachable) rejects with a TypeError, and a request cut short because the signal
 * is too weak to answer in time rejects with an AbortError or TimeoutError; a server answer never does.
 */
export function isNetworkError(error: unknown): boolean {
  if (error instanceof TypeError) return true;
  const name = (error as { name?: unknown } | null)?.name;
  return name === "AbortError" || name === "TimeoutError";
}

let flushing: Promise<number> | null = null;

/**
 * Uploads queued games one by one. A game the server accepted leaves the queue. A game the server refused stays,
 * with the error, so it is never lost and does not block the others. A network error stops the run. Returns how
 * many games were uploaded.
 */
export function flushPendingGames(upload: (payload: ManualImportPayload) => Promise<unknown>, store = defaultStore()) {
  if (flushing) return flushing;
  flushing = (async () => {
    let uploaded = 0;
    for (const entry of loadPendingGames(store)) {
      try {
        await upload(entry.payload);
        uploaded += 1;
        writeJson(store, PENDING_GAMES_KEY, loadPendingGames(store).filter((item) => item.id !== entry.id));
      } catch (error) {
        if (isNetworkError(error)) break;
        const message = error instanceof Error ? error.message : "upload_failed";
        writeJson(store, PENDING_GAMES_KEY, loadPendingGames(store).map((item) => (item.id === entry.id ? { ...item, error: message } : item)));
      }
    }
    return uploaded;
  })().finally(() => {
    flushing = null;
  });
  return flushing;
}

export function discardPendingGame(id: string, store = defaultStore()) {
  writeJson(store, PENDING_GAMES_KEY, loadPendingGames(store).filter((item) => item.id !== id));
}

export const PENDING_CHANGED_EVENT = "movemirror:pending-games-changed";

/** Runs the queue now and whenever the device gets a signal back. */
export function startPendingGamesSync(upload: (payload: ManualImportPayload) => Promise<unknown>) {
  if (typeof window === "undefined") return;
  const run = () => {
    if (!loadPendingGames().length) return;
    void flushPendingGames(upload).then(() => window.dispatchEvent(new CustomEvent(PENDING_CHANGED_EVENT)));
  };
  window.addEventListener("online", run);
  run();
}
