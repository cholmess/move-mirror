import { fetchWithTimeout } from "./fetchWithTimeout";

export type AppSession = { userId: string; displayName: string; mode: "local" | "pilot"; isAdmin: boolean };

/**
 * The signed-in user, `null` when the server answers 401, or `undefined` when the server cannot be reached or does not
 * answer in a few seconds (weak signal), so the app still opens and works offline.
 */
export async function fetchSession(): Promise<AppSession | null | undefined> {
  try {
    const response = await fetchWithTimeout("/api/session", {}, 3000);
    if (response.status === 401) return null;
    if (!response.ok) return undefined;
    return (await response.json()) as AppSession;
  } catch {
    return undefined;
  }
}

export async function startOnboardingImport(): Promise<{ jobIds: string[]; from: string }> {
  const response = await fetch("/api/onboarding/import", { method: "POST" });
  const payload = await response.json();
  if (!response.ok) throw new Error(payload.error ?? "request_failed");
  return payload;
}
