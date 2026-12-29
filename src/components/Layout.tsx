import { useEffect, useRef, useState } from "react";
import { NavLink, Outlet, useLocation } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { useApp } from "../context/AppContext";
import { fetchIdentity } from "../api/gamesClient";
import { LanguageSelector } from "./LanguageSelector";
import { LanguageWelcome } from "./LanguageWelcome";
import { ReportProblem } from "./ReportProblem";
import { BrandMark } from "./BrandMark";
import { hasStoredLocalePreference } from "../i18n/localeStorage";

const MY_GAME = ["/first", "/patterns", "/openings", "/contexts", "/strategy"];
const TRAIN = ["/practice", "/train", "/sparring", "/defense", "/lesson", "/lessons", "/coach", "/plan"];

/**
 * Four places, ordered by the coaching loop: today (the coach's one recommendation plus every other way to train), review after a game,
 * what the games say about you, and whether it is working. The account menu keeps only the game
 * library, imports, features still in testing and the language.
 */
const primary = [
  { to: "/daily", key: "hoy", icon: "today", match: ["/daily", ...TRAIN] },
  { to: "/review", key: "reviewShort", icon: "review", match: ["/review", "/annotate"] },
  { to: "/patterns", key: "myGame", icon: "mygame", match: MY_GAME },
  { to: "/profile", key: "progress", icon: "progress", match: ["/profile", "/exam"] },
] as const;

const menuGroups = [
  { key: "gamesGroup", links: [
    { to: "/games", key: "games" },
    { to: "/import", key: "importGames" },
    { to: "/profile#account", key: "accountLink" },
  ] },
  { key: "betaGroup", links: [
    { to: "/train/guided", key: "guidedTrain" },
    { to: "/transfer", key: "transfer" },
  ] },
] as const;

const myGameTabs = [
  { to: "/first", key: "summary" },
  { to: "/patterns", key: "patterns" },
  { to: "/openings", key: "openings" },
  { to: "/contexts", key: "contexts" },
  { to: "/strategy", key: "strategy" },
] as const;

function Icon({ name }: { name: string }) {
  const p = { fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round" as const, strokeLinejoin: "round" as const };
  return <svg className="nav-icon" width="22" height="22" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
    {name === "today" && <><circle cx="12" cy="12" r="8.5" {...p} /><path d="M12 7.5V12l3 2" {...p} /></>}
    {name === "review" && <><rect x="4" y="4" width="16" height="16" rx="2" {...p} /><path d="M4 12h16M12 4v16" {...p} /><circle cx="16" cy="8" r="1.6" fill="currentColor" /></>}
    {name === "mygame" && <><path d="M5 19V11M10 19V6M15 19v-9M20 19V4" {...p} /></>}
    {name === "train" && <><path d="M12 3l2.6 5.3 5.9.9-4.3 4.1 1 5.8L12 16.4 6.8 19.1l1-5.8L3.5 9.2l5.9-.9z" {...p} /></>}
    {name === "progress" && <><path d="M4 18l5-6 4 3 7-9" {...p} /><path d="M15 6h5v5" {...p} /></>}
  </svg>;
}

export function Layout() {
  const { t } = useTranslation(["navigation", "common"]);
  const { state } = useApp();
  const location = useLocation();
  const [displayName, setDisplayName] = useState(state.username);
  const [showWelcome, setShowWelcome] = useState(() => !hasStoredLocalePreference());
  const menu = useRef<HTMLDetailsElement>(null);

  useEffect(() => {
    fetchIdentity()
      .then((identity) => setDisplayName(identity.displayName || identity.chessComUsernames[0] || state.username))
      .catch(() => setDisplayName(state.username));
  }, [state.username]);
  // Close the menu after navigating.
  useEffect(() => { if (menu.current) menu.current.open = false; }, [location.pathname]);

  const isActive = (match: readonly string[]) => match.some((m) => location.pathname === m || location.pathname.startsWith(`${m}/`));
  const inMyGame = isActive(MY_GAME);
  const initial = (displayName || "?").trim().charAt(0).toUpperCase();

  return (
    <div className="app-shell">
      <header className="app-header">
        <NavLink to="/daily" className="brand" aria-label="MoveMirror">
          <BrandMark size={24} />
          <span className="brand-text"><span className="brand-name">MoveMirror</span><span className="brand-tag">{t("common:productTagline")}</span></span>
        </NavLink>
        <nav className="nav nav-primary" aria-label={t("navigation:ariaMainNav")}>
          {primary.map((link) => (
            <NavLink key={link.to} to={link.to} className={isActive(link.match) ? "nav-link active" : "nav-link"} aria-current={isActive(link.match) ? "page" : undefined}>
              <Icon name={link.icon} /><span>{t(`navigation:${link.key}`)}</span>
            </NavLink>
          ))}
        </nav>
        <div className="header-meta">
          <ReportProblem />
          <details className="nav-more" ref={menu}>
            <summary className="nav-link" aria-label={t("navigation:menu")}><span className="nav-more-label">{t("navigation:more")}</span><span className="avatar" aria-hidden="true">{initial}</span></summary>
            <div className="nav-more-panel">
              <p className="nav-more-who"><span className="avatar" aria-hidden="true">{initial}</span><span>{displayName}</span></p>
              {menuGroups.map((group) => (
                <div className="nav-more-links" key={group.key} role="group" aria-label={t(`navigation:${group.key}`)}>
                  <p className="nav-more-group">{t(`navigation:${group.key}`)}</p>
                  {group.links.map((link) => (
                    <NavLink key={link.to} to={link.to} end className={({ isActive: a }) => (a ? "nav-link active" : "nav-link")}>
                      {t(`navigation:${link.key}`)}
                    </NavLink>
                  ))}
                </div>
              ))}
              <LanguageSelector />
            </div>
          </details>
        </div>
      </header>
      {inMyGame && <nav className="subnav" aria-label={t("navigation:myGameTabs")}>
        {myGameTabs.map((tab) => <NavLink key={tab.to} to={tab.to} className={({ isActive: a }) => (a ? "subnav-link active" : "subnav-link")}>{t(`navigation:${tab.key}`)}</NavLink>)}
      </nav>}
      <main className="app-main" id="main-content">
        {showWelcome && (
          <LanguageWelcome onDone={() => setShowWelcome(false)} />
        )}
        <Outlet />
      </main>
    </div>
  );
}
