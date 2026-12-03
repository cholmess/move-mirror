# Openings (`/openings`)

The openings page answers one question from the player's own games: **in which openings do I usually come out clearly worse, and what should I study?** It does not teach theory itself. It points to one line to study, links it on Lichess, and puts the player's own opening mistakes from those games into the daily session.

## What is measured

For each personal game that reaches the player's 13th move, Stockfish evaluates the position **before the player's 13th move**, from the player's side. That position is one of the decisions the pattern analysis already evaluates, so the request is normally an engine-cache hit. Evaluations are clipped to ±10 pawns so a mate score cannot dominate a median. A game counts as **clearly worse** at −1.5 or below.

The evaluation includes the opponent's mistakes too. It shows how the player usually *comes out* of an opening, not why. The page says so.

## Groups

Openings are recognised from the moves, not from PGN headers (Chess.com only sends an ECO code). Each game belongs to two groups:

- **First moves:** as Black, White's first move (`1.d4`); as White, the player's first move and the reply (`1.e4 c5`).
- **Family:** the most specific entry of a short move-prefix table (`shared/openings/families.js`), for example `1.e4 e5 2.Nf3 Nc6 3.d4` → Scotch Game.

## When a group is a gap (`opening-gap-v1`)

All of these must hold:

- at least 8 games, and at least 3 of them clearly worse;
- a clearly-worse rate of at least 30%;
- at least 12 points above the player's own clearly-worse rate with that colour.

A family gap is shown under its first-move gap when both hold (for example `1.d4` with the Queen's Gambit underneath). These are descriptive rules over the player's games. They are not a probability that the opening causes losses.

## Recommendations

`shared/openings/recommend.js` is a short, hand-picked catalogue: one sound, popular line per situation. Where possible it fits what the player already plays. Against 1.d4, a Caro-Kann player (1.e4 c6) gets the Slav, a French player (1.e4 e6) gets the Queen's Gambit Declined and a 1...g6 or 1...d6 player gets the King's Indian. Situations without an entry get "learn the main line of X up to move 10–12". The suggestion is a study pointer, not an engine verdict.

## Practice

From the games in each gap, the player's own moves up to move 12 that lost at least 1 pawn (from the pattern analysis rows) become "find the move" cards in `/daily`, at most 12 per gap. They use the same card id as the pattern card for that position, so a position is never drilled twice. Each session takes at most 3 new opening cards, in a quota separate from the 8 new pattern cards. Cards of a gap that disappears drop out of new sessions.

## Storage and cost

Per user, `openings/state.json` keeps one evaluation per game (keyed by engine signature, game fingerprint and colour). Unverified results are not stored and are retried. Opening the page evaluates missing games in the engine queue's low-priority lane. No call to Claude is made.

## Limits

- Only games that reach move 13 count.
- Time controls follow the user's coaching policy, like the pattern analysis.
- The catalogue covers the common club openings. Unusual first moves fall back to the generic advice.
