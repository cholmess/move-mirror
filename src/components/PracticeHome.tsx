import { Link } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { DailyHero } from "./DailyHome";

type HubCard = { title: string; body: string; cta: string; to: string; testId: string; startHere?: boolean };

/**
 * "Entrenar": every way to train, grouped by where the material comes from, so a player can find
 * defense, sparring and lessons without opening the account menu.
 */
export function PracticeHome() {
  const { t } = useTranslation("practice");
  const groups: { key: string; cards: HubCard[] }[] = [
    { key: "personal", cards: [
      { title: t("patternsTitle"), body: t("patternsBody"), cta: t("patternsStart"), to: "/patterns", testId: "hub-patterns" },
      { title: t("hub.coach.title"), body: t("hub.coach.body"), cta: t("hub.coach.cta"), to: "/coach", testId: "hub-coach" },
      { title: t("hub.review.title"), body: t("hub.review.body"), cta: t("hub.review.cta"), to: "/review", testId: "hub-review" },
    ] },
    { key: "play", cards: [
      { title: t("play"), body: t("playBody"), cta: t("playStart"), to: "/sparring", testId: "hub-sparring" },
      { title: t("defenseTitle"), body: t("defenseBody"), cta: t("defenseStart"), to: "/sparring?topic=defense", testId: "hub-sparring-defense" },
      { title: t("closed"), body: t("closedBody"), cta: t("closedStart"), to: "/sparring?topic=plans", testId: "hub-sparring-plans" },
    ] },
    { key: "general", cards: [
      { title: t("hub.defenseLab.title"), body: t("hub.defenseLab.body"), cta: t("hub.defenseLab.cta"), to: "/defense", testId: "hub-defense" },
      { title: t("hub.lesson.title"), body: t("hub.lesson.body"), cta: t("hub.lesson.cta"), to: "/lesson", testId: "hub-lesson" },
      { title: t("hub.positions.title"), body: t("hub.positions.body"), cta: t("hub.positions.cta"), to: "/train", testId: "hub-positions" },
    ] },
  ];
  return <div className="page train-hub" data-testid="practice-home">
    <h1>{t("hub.title")}</h1>
    <p className="lede">{t("hub.lede")}</p>
    <DailyHero />
    {groups.map((group) => <section className="hub-group" key={group.key} aria-labelledby={`hub-${group.key}`}>
      <div className="hub-group-head">
        <h2 id={`hub-${group.key}`}>{t(`hub.${group.key}.title`)}</h2>
        <p className="muted small">{t(`hub.${group.key}.note`)}</p>
      </div>
      <div className="practice-cards">
        {group.cards.map((card) => <section className={card.startHere ? "card hub-card hub-card-start" : "card hub-card"} key={card.testId} data-testid={card.testId}>
          {card.startHere && <span className="hub-badge">{t("hub.startHere")}</span>}
          <h3>{card.title}</h3>
          <p>{card.body}</p>
          <Link className={card.startHere ? "btn primary" : "btn"} to={card.to}>{card.cta}</Link>
        </section>)}
      </div>
    </section>)}
  </div>;
}
