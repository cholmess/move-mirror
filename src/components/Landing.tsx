import { Chessboard } from "react-chessboard";
import type { Square } from "chess.js";
import { useTranslation } from "react-i18next";
import { LanguageSelector } from "./LanguageSelector";
import { BrandMark } from "./BrandMark";

// A real moment of the kind the coach finds: 4.Qh5?? and the knight on f6 takes it.
const FEN = "r1bqkb1r/pppp1ppp/2n2n2/4p2Q/2B1P3/8/PPPP1PPP/RNB1K1NR b KQkq - 3 4";
const ARROWS: Array<[Square, Square, string]> = [["d1", "h5", "rgba(248,113,113,.85)"], ["f6", "h5", "rgba(110,231,183,.9)"]];

type Step = { t: string; b: string };
type Diff = { no: string; yes: string };

/** What someone without an invitation sees: the concept, how it works, and how to get in. */
export function Landing() {
  const { t } = useTranslation("common");
  const steps = t("landing.steps", { returnObjects: true }) as Step[];
  const diffs = t("landing.diffs", { returnObjects: true }) as Diff[];
  return <div className="landing" data-testid="pilot-unauthorized">
    <header className="landing-top">
      <span className="landing-brand"><BrandMark /> MoveMirror</span>
      <span className="landing-top-right"><span className="landing-tag">{t("landing.tag")}</span><LanguageSelector compact /></span>
    </header>

    <section className="landing-hero">
      <div className="landing-copy">
        <h1><span>{t("landing.headline1")}</span> <span className="landing-h-strong">{t("landing.headline2")}</span></h1>
        <p className="landing-sub">{t("landing.sub")}</p>
        <div className="landing-ctas">
          <a className="btn primary landing-cta" href="#invitacion">{t("landing.cta")}</a>
          <a className="btn ghost landing-cta" href="#como">{t("landing.ctaHow")}</a>
        </div>
        <p className="landing-help" id="invitacion">{t("landing.inviteHelp")}</p>
      </div>
      <figure className="landing-picture" aria-label={t("landing.boardCaption")}>
        <div className="landing-board">
          <Chessboard id="landing-board" position={FEN} arePiecesDraggable={false} customArrows={ARROWS}
            customBoardStyle={{ borderRadius: "10px", boxShadow: "0 0 0 1px #2a3348" }}
            customDarkSquareStyle={{ backgroundColor: "#2f6b55" }} customLightSquareStyle={{ backgroundColor: "#dfe9e2" }}
            customSquareStyles={{ h5: { background: "radial-gradient(circle, rgba(248,113,113,.55) 0 55%, transparent 56%)" } }} />
        </div>
        <div className="landing-coach">
          <p className="landing-coach-label">{t("landing.cardLabel")}</p>
          <p className="landing-coach-title">{t("landing.cardTitle")}</p>
          <p className="landing-coach-stat">{t("landing.cardStat")}</p>
          <p className="landing-coach-hyp">{t("landing.cardHyp")}</p>
          <p className="landing-coach-next">→ {t("landing.cardNext")}</p>
        </div>
        <figcaption>{t("landing.boardCaption")}</figcaption>
      </figure>
    </section>

    <section className="landing-band" id="como">
      <h2>{t("landing.howTitle")}</h2>
      <ol className="landing-steps">
        {steps.map((s, i) => <li key={s.t}><span className="landing-step-n" aria-hidden="true">{i + 1}</span><h3>{s.t}</h3><p>{s.b}</p></li>)}
      </ol>
    </section>

    <section className="landing-band landing-diff">
      <h2>{t("landing.diffTitle")}</h2>
      <ul className="landing-diffs">
        {diffs.map(d => <li key={d.yes}><span className="landing-no">{d.no}</span><span className="landing-yes">{d.yes}</span></li>)}
      </ul>
    </section>

    <section className="landing-band landing-close">
      <h2>{t("landing.closeTitle")}</h2>
      <p>{t("landing.closeBody")}</p>
      <p className="landing-privacy">{t("landing.privacy")}</p>
    </section>
    <footer className="landing-footer"><BrandMark /> {t("landing.footer")} · 2026</footer>
  </div>;
}
