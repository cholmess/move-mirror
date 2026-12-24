/** Positions seen in the last two weeks in any training mode, oldest first. Without the server, nothing counts as seen. */
export async function fetchSeenPositions(): Promise<Set<string>> {
  try {
    const response = await fetch("/api/positions/seen");
    if (!response.ok) return new Set();
    return new Set(((await response.json()) as { keys: string[] }).keys);
  } catch { return new Set(); }
}

export async function markPositionSeen(fen: string): Promise<void> {
  await fetch("/api/positions/seen", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ fen }) });
}
