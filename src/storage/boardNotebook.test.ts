import { describe, expect, it } from "vitest";
import {
  discardPendingGame,
  flushPendingGames,
  isNetworkError,
  loadCurrentGame,
  loadPendingGames,
  queuePendingGame,
  saveCurrentGame,
  type ManualImportPayload,
} from "./boardNotebook";

function memoryStore() {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => map.get(key) ?? null,
    setItem: (key: string, value: string) => void map.set(key, value),
    removeItem: (key: string) => void map.delete(key),
  };
}

const payload = (tag: string): ManualImportPayload => ({
  startingFen: "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1",
  movesUci: ["e2e4"],
  result: "1-0",
  playerColor: "white",
  draft: false,
  metadata: { opponentName: tag },
});

describe("board notebook", () => {
  it("treats a request cut short by a weak signal like no signal, but not a server refusal", () => {
    expect(isNetworkError(new TypeError("Failed to fetch"))).toBe(true);
    expect(isNetworkError(Object.assign(new Error("request_timeout"), { name: "TimeoutError" }))).toBe(true);
    expect(isNetworkError(new DOMException("aborted", "AbortError"))).toBe(true);
    expect(isNetworkError(new Error("invalid_manual_game"))).toBe(false);
  });

  it("restores the game in progress and drops corrupt moves", () => {
    const store = memoryStore();
    saveCurrentGame({
      startingFen: "start",
      moves: ["e2e4", "bad", "e7e5"],
      cursor: 9,
      result: "*",
      playerColor: "black",
      metadata: { opponentName: "Ana" } as never,
      updatedAt: "2026-12-03T10:00:00.000Z",
    }, store);
    const game = loadCurrentGame(store);
    expect(game?.moves).toEqual(["e2e4", "e7e5"]);
    expect(game?.cursor).toBe(2);
    expect(game?.playerColor).toBe("black");
  });

  it("uploads queued games, keeps refused ones with their error and stops on a network error", async () => {
    const store = memoryStore();
    queuePendingGame(payload("ok"), store);
    queuePendingGame(payload("refused"), store);
    queuePendingGame(payload("offline"), store);
    queuePendingGame(payload("later"), store);
    const uploaded = await flushPendingGames(async (p) => {
      if (p.metadata.opponentName === "refused") throw new Error("illegal_move_at_ply_1");
      if (p.metadata.opponentName === "offline") throw new TypeError("Failed to fetch");
      return {};
    }, store);
    expect(uploaded).toBe(1);
    const left = loadPendingGames(store);
    expect(left.map((g) => g.payload.metadata.opponentName)).toEqual(["refused", "offline", "later"]);
    expect(left[0].error).toBe("illegal_move_at_ply_1");
    discardPendingGame(left[0].id, store);
    expect(loadPendingGames(store)).toHaveLength(2);
  });
});
