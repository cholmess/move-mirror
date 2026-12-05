# Where I lose points (`/contexts`)

The page answers one question from the player's own games: **in which situations do I make costly moves more often than usual?** It follows the openings page (`docs/openings.md`): a diagnosis against the player's own average, one concrete piece of advice, the costliest examples, and practice in `/daily`.

## What is measured

Every own decision the pattern analysis already evaluated (`patterns.decisionRows()`). A decision is an **error** when it loses at least 120 centipawns (`LOSS_THRESHOLD`, the same "costly move" the patterns use) or misses a mate. The player's **usual rate** is errors / decisions over all analysed games. No engine call is made and nothing is stored: the page is computed on request.

## Contexts (`shared/contexts/contexts.js`)

| Dimension | Contexts | Source |
|---|---|---|
| Phase | opening (moves 1–12), middlegame, endgame | move number; endgame = `positionContext().endgame` (little material) |
| Clock | more than 5 min, 2–5 min, under 2 min | remaining clock **before** the move, from `[%clk]` in the raw PGN |
| Speed | under 5 s, 5 s or more | clock before + increment − clock after; only after the opening |
| Centre | open, closed | `positionContext().closed` (2+ locked pawn pairs) |
| Kings | same side, opposite sides, own king in the centre | king files in the FEN; middlegame only |
| Colour | white, black | player colour |

Clocks are read from the raw PGN kept by the games store (`readRawPgns`). Chess.com PGNs carry `[%clk]`; Lichess imports are requested without clocks and scoresheets have none, so those games simply have no clock or speed context.

## When a context is a weak spot (`context-weak-v1`)

All of these must hold:

- at least 30 decisions from at least 5 games (otherwise the row is shown greyed as "few games" and never diagnosed);
- at least 5 errors;
- an error rate at least 1.4 times the player's usual rate and at least 3 points above it.

Weak spots are ordered by excess errors (errors above what the usual rate predicts). Contexts overlap (low clock usually means a late phase), so a weak spot describes where errors happen, not why.

## Practice

The costliest errors of each weak context (at most 12) become "find the move" cards in `/daily`, tagged with `contextId`. They use the same card id as the pattern or opening card for that position, so a position is never drilled twice. Each session takes at most 2 new context cards, in a quota separate from pattern and opening cards. Cards of a context that stops being a weak spot drop out of new sessions.

## Advice

Each context has one fixed, hand-written piece of advice in `src/i18n/locales/*/contexts.json`. It is a study pointer, not an engine verdict.
