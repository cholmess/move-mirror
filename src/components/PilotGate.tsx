import { useEffect, useState, type ReactNode } from "react";
import { useTranslation } from "react-i18next";
import { fetchSession, type AppSession } from "../api/sessionClient";
import { fetchIdentity } from "../api/gamesClient";
import { Onboarding } from "./Onboarding";

type GateState =
  | { kind: "loading" }
  | { kind: "unauthorized" }
  | { kind: "onboarding"; session: AppSession }
  | { kind: "ready" };

/**
 * Pilot mode only: without a session the app asks for the invitation link; on first access it runs onboarding.
 * Local mode, or a server that cannot be reached, renders the app as before.
 */
export function PilotGate({ children }: { children: ReactNode }) {
  const { t } = useTranslation("common");
  const [state, setState] = useState<GateState>({ kind: "loading" });

  useEffect(() => {
    let cancelled = false;
    (async () => {
      const session = await fetchSession();
      if (cancelled) return;
      if (session === null) return setState({ kind: "unauthorized" });
      if (!session || session.mode !== "pilot") return setState({ kind: "ready" });
      try {
        const identity = await fetchIdentity();
        if (!cancelled) setState(identity.onboardedAt ? { kind: "ready" } : { kind: "onboarding", session });
      } catch {
        if (!cancelled) setState({ kind: "ready" });
      }
    })();
    return () => { cancelled = true; };
  }, []);

  if (state.kind === "loading") return <p className="muted" aria-live="polite">{t("loading")}</p>;
  if (state.kind === "unauthorized") {
    return (
      <main className="container">
        <section className="card" data-testid="pilot-unauthorized">
          <h1>{t("pilot.unauthorizedTitle")}</h1>
          <p>{t("pilot.unauthorizedBody")}</p>
        </section>
      </main>
    );
  }
  if (state.kind === "onboarding") {
    return <Onboarding displayName={state.session.displayName} onDone={() => setState({ kind: "ready" })} />;
  }
  return <>{children}</>;
}
