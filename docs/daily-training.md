# Daily training loop

The daily loop puts practice volume first. It has four parts. All of them live under `/daily` and `/review`, and the home page shows a one-button entry.

## 1. Today's session (`/daily`)

The session lasts about 20 minutes and has up to 30 items, in this order:

1. **Due reviews.** Spaced repetition puts positions from your own games before puzzles.
2. **New mistakes from your games**, up to 8. Each analysed costly decision becomes two cards:
   - **Refutation:** your move is already on the board, and you play the opponent's strongest reply. This trains the blunder check directly.
   - **Find the move:** find a better move than the one you played. Any engine-verified alternative is accepted (`verified_best` or `verified_acceptable`).
3. **New puzzles**, up to 15, from the Lichess database. They are close to your level (see below) and weighted toward your recurrent patterns. Two thirds are framed as refutations. A move that is not the puzzle's is checked with the engine before it counts as wrong (`shared/evaluation/alternative.js`, `puzzle-alternative-v1`): it is right when it loses at most 50 centipawns against the puzzle's move (10% of the score in bigger advantages), or when it also forces mate, even a slower one. The puzzle then ends there. If the engine cannot answer, the item does not count.

Items have a clock: 30 s for refutations and 45 s for finding the move. The grade comes from what you did, not from a self-rating:

- **again:** wrong answer or solution revealed;
- **hard:** right, but over the time limit;
- **easy:** right, in under a third of the time limit;
- **good:** right, otherwise.

The scheduler is SM-2 style (`shared/daily/srs.js`). A missed card comes back the next day.

The two cards of one mistake never share a session, and the second waits until the first was last answered 7 days ago (`SIBLING_DAYS`), so one does not give the other away. A card that is due as a review is labelled "Review".

**Repeats across modes** (`shared/positions/seen.js`, `server/positions/seen.mjs`). Spaced review belongs to this session. Every other mode (long calculation, pattern practice, defense, sparring positions, general exercises, level exam puzzles) avoids positions seen in any mode in the last 14 days, unless you pick the position yourself or nothing else is left. New cards here wait too when their position was just seen in another mode. Post-game review and annotation do not count as "seen": you chose that game, and its mistakes should come back as drills.

## 2. Post-game review (`/review`)

For each analysed game, the review shows the three costliest decisions. For each one, before showing the engine, it asks:

1. what you would play now (optional move on the board);
2. what happened in the game (didn't see the reply / saw it but misjudged / time trouble / no plan / other).

Then it shows your move, the opponent's punishment and the engine's line. The self-reports are the first direct evidence about *why* the mistakes happen. The pattern detector deliberately leaves the cause as "unknown".

"Fetch my latest games" imports the current month from the Chess.com and Lichess usernames in your player identity. Analysis then runs in the background.

## 3. Weekly progress

The headline metric is **pieces lost per 100 of your decisions** (`piece-loss` pattern), with a goal line at 1.5. It is shown with:

- your rating at the end of each week, as a separate chart (never a dual axis);
- training minutes, training days and accuracy;
- a breakdown by time control;
- the distribution of causes you reported in game reviews.

This view is descriptive only. It does not claim causation.

## 4. Explanations

**Checked summary.** "Why?" always shows a summary built from board facts computed with chess.js: what the reply captures or checks, forks, the material lost in the line, and the better move.

**AI wording.** When Anthropic credentials are available (`ANTHROPIC_API_KEY`, or an `ant auth login` profile), Claude (`claude-sonnet-5-5` by default, low effort, server-side refusal fallback) also words the explanation. The text is accepted only if every move and square it mentions belongs to the verified lines and every claim rests on the numbered facts (see "Claims rest on facts" below). Otherwise only the checked summary is shown.

- Accepted texts are cached in `data/explain/cache.json`.
- `MOVE_MIRROR_LLM=off` disables the AI wording.
- `MOVE_MIRROR_LLM_MODEL` overrides the model.
- Prompt version `grounded-explain-v5`: the player's rating range (from the approximate rating in the player identity, default 1200–1500) travels in the user message, so the system prompt stays cacheable.

Explanations send only the FEN-derived facts (moves in SAN and piece names). Your username and game metadata are never sent.

## Puzzle bank

```bash
# Lichess puzzle DB, CC0, about 250 MB compressed
curl -LO https://database.lichess.org/lichess_db_puzzle.csv.zst
npm run puzzles:import -- --file lichess_db_puzzle.csv.zst   # needs zstd (brew install zstd)
```

The import:

- keeps legal, popular puzzles of up to 8 plies, rated 800–2600;
- keeps only themes that map to MoveMirror patterns (`shared/daily/puzzles.js`);
- caps each pattern group so the bank stays balanced.

The bank is written to `data/puzzles/bank.json`. `PUZZLE_BANK_FILE` can point to another bank. A `.csv` file also works, which is how tests use `fixtures/puzzles/sample.csv`.

## 15+10

Verified 15+10 games are now coaching eligible under their own policy, `rapid-15p10-coaching-v1`. 10+0 keeps `rapid-10m-coaching-v1`. Slower games give room to run the blunder check on every move. The weekly view splits metrics by control, so the two are never silently mixed. Transfer cohorts and their 10+0 detector are unchanged.

## Evidence boundaries

The daily domain stores its own state in `data/daily/` (`DAILY_DATA_DIR`). It never writes pattern mastery, practice exposures, transfer cohorts or the validation ledger. It reads the pattern analysis only.

## Coach mode: weekly plan and your own analysis

**Weekly plan** (top of `/daily`, `GET /api/daily/plan`, rules `weekly-coach-plan-v1` in `shared/daily/plan.js`):

- **Focus.** The pattern with the most costly mistakes in your games of the last 28 days (at least 3). It is locked for the ISO week in `data/daily/state.json` (`plans`), so drills and the check don't move mid-week.
- **Drills first.** The focus pattern's weight is tripled when today's session orders new own mistakes and puzzles, so its positions from your own games come first.
- **Weekly check.** The focus mistake per 100 of your moves in the last 7 days against the 28 days before. "Improving" needs ≤ 0.8× the baseline, "worse" ≥ 1.2× (and +0.5), with at least 40 recent and 80 baseline moves; otherwise "too early to tell". Six weeks of history are shown as a table. Descriptive only.
- **Commitments.** Train on 5 days, do focus drills, review the week's analysed games, give your own analysis on 3 moments.

**Your own analysis** (`/review`, think-aloud `think-aloud-v1` in `shared/daily/thinking.js`):

- Before the engine is shown, you can type or dictate what you were thinking. Dictation uses the browser's Web Speech API (Chrome, Edge, Safari; the mic button is hidden where it isn't available). Only the text is stored, never audio.
- A deterministic reading runs with no AI: did you look at the opponent (checks, captures, threats, in es/en/de), did you name the actual punishing reply (SAN in English, Spanish or German piece letters, or its square, including spoken squares like "efe tres"), and which legal candidate moves you named.
- "What does the coach think?" asks Claude (`think-aloud-coach-v3`, structured output, low effort, server-side fallback) for 2-4 sentences on the thinking process. The text is accepted only if every move and square it names is in the verified lines or among your own legal candidates. It counts toward `MOVE_MIRROR_LLM_DAILY_LIMIT` and is cached.
- The weekly plan shows how you think over the week: share of analyses where you considered the opponent, share where you named the punishing reply, average candidates.

## Strategic play (`/strategy`)

Rules `strategy-themes-v1` in `shared/strategy/themes.js`; pure read of the pattern analysis, no extra engine runs.

- **Strategic decision:** a quiet move (no capture, check, mate or promotion in your move or the engine's move, no capture of a piece or mate in the reply, no tactical pattern) from ply 8 on, where the engine preferred another move by 0.6 to 3 pawns.
- **Theme**, from board facts after your move vs after the engine's move: `development` (opening, engine develops a minor piece or castles), `king-safety` (engine castles, or you pushed a pawn from your own side and lost shelter in front of your castled king), `endgame-king` (≤ 26 points of material, engine centralises the king), `pawn-structure` (your pawn move created isolated/doubled pawns or holes on your 3rd-4th ranks), `piece-activity` (≥ 4 fewer piece moves, or a piece to the back rank or a knight to the rim), otherwise `plan`.
- **Main theme:** the theme with most cases (≥ 3) once 60 quiet moves are analysed; `plan`, the catch-all, only when no concrete theme qualifies.
- **Lesson:** idea, three principles and two questions per theme (i18n `strategy.json`), up to 6 examples from your games with the engine line and checked facts (shelter pawns, new holes, new isolated pawns, piece moves).
- **Explain the plan:** Claude (`strategy-plan-v4`, low effort, server-side fallback) words the strategic idea. Accepted only if every move and square comes from your move, the engine line or the listed pawn squares. Cached and counted in the daily LLM cap.
- **Practice:** up to 10 positions per qualifying theme become "find the plan" cards (any engine-verified good move counts), 2 new per daily session, the week's strategic theme first. The weekly plan shows the strategic theme of the week and its drills.
- Shallow engine budgets make small evaluation gaps noisy, which is why the lower bound is 0.6 pawns. Checked on the 800 critical positions from the Fase 2 data: of 276 positions in the 0.6-3 pawn band, 169 were strategic (57 piece activity, 19 pawn structure, 86 plan, a few of the rest).

### Find the plan, Socratic style (`find-plan-v1`)

Strategic cards are their own kind, `find-plan` (5 minutes, not 45 seconds). Before you may move (`plan_first` otherwise):
- **Two board questions at most**, chosen from the theme and the board (`shared/strategy/socratic.js`): your worst-placed piece (the three least mobile pieces or any minor still at home all count), a weak square in the enemy camp (holes no enemy pawn can attack), is your king safe (enemy pieces hitting the king zone, pawn shelter), where your king should go in an endgame (any square towards the centre), which minor piece is undeveloped. Answers are checked with chess.js; several can be right.
- **In your own words:** what your opponent wants and your plan, plus how sure you are (1-3).
- **Decision and reasoning are graded apart.** The move is checked as before (engine-verified alternatives count). A right move with a wrong board reading is graded "hard", so the card comes back sooner. The log keeps `reasoningCorrect` and `confidence`; the weekly plan shows how often your board reading was right.
- **Coach comment** (`find-plan-coach-v4`, structured output): Claude says whether your plan is the engine's idea, a sound alternative or misses the point, with one question to reuse. It gets the full position, the checked answers and the engine line; the text is kept only if every move and square it names is in those facts or among legal moves you wrote. Cached, counted in the daily LLM cap.
- Strategic cards stored before this change are turned into `find-plan` cards on the next sync.

## One coach brain (`coach-brain-v1`)

`shared/coach/brain.js` is the single place that decides what you work on. It adds no new model of the player; it reuses the existing pieces:
- **Tactical focus:** the adaptive curriculum (`shared/patterns/curriculum.js`), which already reads each pattern's hypothesis, blind holdout results and transfer to real games, and picks a primary, a support and a maintenance pattern. The week's focus on `/daily` is now the curriculum's primary pattern; the plain "most repeated mistake in 28 days" rule is only the fallback when there is no curriculum yet. A locked week is never changed. Daily session weights follow the same slots (primary x3, support x2, maintenance x1, the rest by real-game errors), so `/coach`, `/practice` and `/daily` agree.
- **Strategic themes are hypotheses** of category `strategic_planning`. Real-game mistakes make a theme a *candidate*. After 4 *different positions seen for the first time* it becomes *supported* (board reading right under 50%), *contradicted* (reading and move both right at least 75%: you understand it, so the coach moves to another theme next week) or stays *tentative*. Supported themes come first; the catch-all "plan" theme comes last.
- **Evidence integrity (`coach-brain-v2`).** Only the first answer to a position is an observation (each answer logs `priorReps`; older logs use the first appearance of the card). Repeats are practice and never decide. A revealed solution is neither mastery nor failure, and it burns the position. Board questions left blank make the reading unknown (`planAnswered: false`, reading `null`), not wrong, and they no longer lower the SRS grade. Only the last 8 independent positions decide, so new misses reopen a theme that was set aside. Stages are kept apart: understanding (readings on unseen positions) and practice are measured; generalization and transfer are reported as `not_measured` for strategy and never claimed.
- The weekly plan shows where the focus came from (curriculum action, working hypothesis) and the strategic hypothesis status. Nothing here is causal or certain.

## First finding after onboarding (`/first`, `first-finding-v1`)

Onboarding now ends on `/first` instead of `/daily` (and `/daily` shows a banner until the first session is started). It is deterministic, no LLM:
- **Honest gate.** Under 10 analysed games it says how many it has and that it will not invent a finding; with no recurrent pattern it says so. The page refreshes while the analysis runs.
- **One finding.** The coach brain's primary pattern (else the recurrent pattern with most errors): how many times, in how many different games, and its share of the player's costly mistakes.
- **Tentative hypothesis** from the punishing replies, replayed with chess.js (`shared/coach/first-finding.js`): if at least 60% of them captured the piece that had just moved (or gave check), "reply search" (check what the opponent can do to the piece you move); if at most 40%, "consequence evaluation" (look at what the move leaves behind); otherwise, or with fewer than 4 replies, it says it does not know yet. This discriminates even for piece loss, whose definition already implies a capture. Always labelled as a hypothesis, not a diagnosis.
- **Three own positions**, from different games first and most costly first, as a short session of its own (`kind: "first"`, refutation cards for "reply search", find-move otherwise). It does not count as today's daily session. Daily state keeps `first` (session, pattern, hypothesis category).

## Player level

The coach is calibrated to the player's level (`shared/coach/level.js`, `player-level-v1`):

- **Level.** The rating typed in onboarding, otherwise the median of the player's last 10 rated games. Lichess game ratings are lowered by 250 so Chess.com, Lichess and over-the-board ratings sit on one scale.
- **Puzzles** aim at the level plus 250, because puzzle ratings are on the Lichess scale.
- **Errors.** From level 1800, a move that loses 0.8 pawns counts as an error (1.2 below that). Each game uses the player's rating in that game. The threshold used is stored on each analysed move, and "Where I lose points" shows it.
- **Engine depth.** From level 1900, quiet inaccuracies (0.5–3 pawns) are confirmed at the deep budget (500k nodes) instead of only the shallow one.
- **Explanations** from Claude, including the pedagogical diagnosis, use a rating range of ±150 around the level and the player's language.

Games of players below 1800 keep their existing analysis. A stronger player's games are analysed again with the new threshold.

## Claims rest on facts

Every coach explanation from Claude (move explanations, feedback on your own analysis, strategic explanations and "find the plan" feedback) follows `coach-claims-v3` (`shared/coach/claims.js`):

- **Facts first.** Before asking Claude, the app replays the engine lines with chess.js and lists numbered facts: the opponent's threats before the move, what the engine's reply does (capture, check, mate, new attacks), the material each line wins or loses, what the move leaves undefended, and what happens to the king (lost pawn cover, checks, mate). A line that stops on a capture the other side can take back does not count as a material loss.
- **Claims cite facts.** Claude answers as a list of sentences, each with the ids of the facts it rests on. Advice and questions cite none.
- **Checked beyond moves.** A sentence that says a side wins or loses material (or a named piece), that a king is exposed, that there is mate, or that something is threatened is rejected unless one of its cited facts says so. The check reads Spanish, English and German.
- **Sides, amounts, pins and forks (`coach-claims-v3`).** Who wins or loses, whose king is exposed, who gives mate and how many pieces must match the cited facts, when the sentence says so. "Loses the rook" needs a line that loses it; a piece that is only attacked supports "hangs" or "could lose". A pin or a fork needs its own fact. The reading rules are in `shared/coach/claim-language.js`. In a refutation drill "you" plays the reply, so only the moves tell the side. Positional remarks (weak pawns, control of the centre) are not checked.
- **One retry.** A rejected answer is asked for once more with the reason. If the second answer also fails, only the checked summary is shown. Both calls count in the token usage.

## Serious calculation (`/calc`, `serious-calc-v2`)

Long calculation the way strong coaches train it (Kotov, Dvoretsky, Aagaard): few hard positions, plenty of time, no moving the pieces, the whole tree written down before the move. Rules in `shared/calculation/tree.js`, service in `server/calculation/`.

- **Positions.** 3 per session: the player's own clear, costly mistakes (≥ 1.5 pawns or a missed mate) whose engine line has at least 3 plies, one per game, the week's focus pattern first; long Lichess puzzles (≥ 3 solver moves, a little above the puzzle level) fill the gaps. A position is never offered twice.
- **Time.** About 15 minutes per position. The clock only counts up; there is no penalty.
- **The tree.** Up to 8 lines in SAN (English, Spanish or German piece letters, `R` read as rook or king, whichever is legal), each with a verdict at the end (winning / better / equal / worse / losing), then the chosen move. Lines are checked with chess.js as they are typed.
- **Engine tree.** Root MultiPV 3 at 500k nodes, the best reply to each of the player's candidates (up to 4) at 300k, five replies to the chosen move at 500k, the end of each line at 150k. About 3 s per tree with Stockfish 16.
- **Four checks, graded apart.** Candidates (one of them within 0.8 pawns of the best move), defence (the player's lines after the chosen move include the engine's best reply or one within 0.3 pawns of it; trees corrected before v2 keep their old result), evaluation (the verdict at the end of the main line, the longest line of the chosen move, is within one step of the engine's; optimistic misjudgements of two steps or more are listed), decision (the chosen move is within 0.8 pawns of the best).
- **Coach comment.** Claude (`serious-calc-coach-v2`, claims rest on numbered facts, moves only from the two trees) comments on the process: what the tree did well, the main gap, one habit. Cached and counted in the daily LLM cap.
- **Week.** Two sessions a week (a session counts with at least 2 positions corrected). It is a commitment in the weekly plan, and "Hoy" recommends it after the daily session while the week needs one, at most once a day.
- Stored in the daily state under `calc`. Descriptive only: it does not claim that calculation in real games improves.

## Training format by level (`training-format-v1`)

The weekly focus adapts *what* is trained. `shared/coach/format.js` adapts *how*: the mix of quick tactics, plans, long calculation and endgames changes with the player's level (typed in the profile, otherwise the median of the last rated games; unknown → club).

| Band | Level | Quick cards/day (clock) | Plan cards/day | Endgame share of new puzzles | "Cálculo serio"/week | Week split quick · plans · calc |
|---|---|---|---|---|---|---|
| base | < 1400 | 20 (30/45 s) | 1 | 10 % | 1 | 52 · 17 · 31 % |
| club | 1400–1699 | 16 (30/45 s) | 2 | 20 % | 2 | 30 · 25 · 45 % |
| advanced | 1700–1999 | 10 (45/75 s) | 3 | 35 % | 3 | 19 · 29 · 52 % |
| expert | ≥ 2000 | 8 (60/90 s) | 3 | 40 % | 3 | 16 · 30 · 54 % |

- Quick tactics are capped: missing plan cards are not replaced by more quick cards.
- From 1700, "Hoy" recommends long calculation before the quick session on days the week still needs one.
- The clocks are stored with each session, so a level change never moves a session in progress.
- The split is the plan (minutes planned), not a measurement of time spent.

## Study cycle and monthly review (`/plan`, `study-cycle-v1`)

A plan with a horizon, the way a coach sets one. Rules in `shared/coach/cycle.js`, service in `server/cycle/`, state in the daily store under `cycles`.

- **Length.** 8 or 12 weeks, in four-week blocks ("months"). Phases: foundation → (consolidate) → transfer into real games.
- **Objectives**, measured from the 8 weeks of games before the start: the tactical focus per 100 own moves down to 70 % of the starting point; board readings on new "find the plan" positions ≥ 60 %; "Cálculo serio" sessions (format's sessions/week × weeks) with each tree check ≥ 60 %; training days per week. The player can add a goal in their own words.
- **One focus per block.** The block's tactical pattern and strategic theme feed the weekly plan (`preferred` focus, theme), so the week's focus stays for the month. Starting a cycle keeps the week's locked focus. The block's training-day target replaces the weekly 5.
- **Monthly review** when a block ends (Hoy's coach pick shows it first, after a session in progress). Same numbers as "this month so far": tactical rate vs the starting point (≥ 80 moves on both sides, else "not enough data"; better ≤ 0.8×, worse ≥ 1.2× and +0.5), readings, calc sessions and check pass shares, training days, games played and reviewed, rating before/after.
- **What changes** (deterministic): target met → next pattern (curriculum support, then most errors); not enough data → keep and play games; going down → keep; flat with the plan done (≥ 60 % of days) → keep the goal and add one "Cálculo serio" a week (max 3), which already starts with the focus pattern's own positions; flat with the plan not done → keep, it can't be blamed yet. Theme mastered (≥ 75 % readings and moves) → next theme. The weakest calculation check gives the habit of the month. Under 60 % of training days → one day less (min 3); ≥ 90 % → one day more (max 5). The player applies the changes or keeps the plan, and may write how the month felt.
- A late review moves the following blocks so a month is always four weeks. Descriptive only: no claim that the training caused the change.

## Annotate your whole game (`/annotate`, `game-annotation-v1`)

The Dvoretsky / Yusupov / Botvinnik method: the player annotates the whole game before any engine line is shown, then the reasoning is corrected. Rules in `shared/annotation/annotate.js`, service in `server/annotation/`, state in the daily store under `annotations` (by game id).

- **Annotate first.** Step through the game; mark 2-10 moments (3-6 recommended). Each mark: a sign for the move (!!, !, !?, ?!, ?, ??), how the player stood after it (winning … losing, from their side), what they thought (typed or dictated), and optionally a better move (Spanish/German piece letters accepted). Drafts autosave; nothing from the engine is sent before hand-in. The game can be annotated before it is analysed; the correction waits for the analysis.
- **Checks** (engine at 300k nodes per position): critical moments found (the player's ≤ 5 costliest clear mistakes; a mark on the move or the two plies before counts), sign vs move cost (good ≤ 30 cp, inaccuracy ≤ 80, mistake ≤ 200, blunder above; inaccuracies accept any sign but !! and ??), evaluation within one step (else optimistic / pessimistic), better move within 80 cp of the best.
- **Habit** from the weakest part, in fixed order: missed turning points, optimistic evaluations, better moves that don't work, wrong signs, pessimistic evaluations, only the opponent's moves annotated.
- **Spaced repetition.** Critical moments missed, and found without a working better move, become own cards (both framings) due tomorrow; an earlier due date is kept.
- **Coach** (`game-annotation-coach-v2`): optional Claude comment on the reasoning, with numbered claim facts for the (≤ 3) most costly moments, and only moves from the facts. Same cache and daily cap as the other coach comments.
- A submitted annotation counts the game as reviewed in the weekly plan and in "Hoy".

## Level exam (`/exam`, `level-exam-v1`)

Passing says that ten positions of that difficulty were solved almost without a miss. The app does not present it as the player's Elo.

To claim a level, the player proves it in one sitting. Rules in `shared/exam/exam.js`, service in `server/exam/`, state in the daily store under `exam`. Levels 1000-2200 in steps of 200, on the level scale (Chess.com / OTB).

- **Tactics.** 8 Lichess puzzles in a window around the level's puzzle rating (level + 250, from -50 to +250), no endgames, at most two per pattern group. Line length grows with the level: 2 moves of the player's own up to 1200, 3 from 1400, 4 from 2000 (the bank keeps lines of up to 4). When the bank is short, the window widens first and the length drops by one last (`relaxed`, shown to the player). Clock: 45 s + 60 s per own move; running out counts as a miss. A different move that the engine finds just as good solves the puzzle (same check as in the daily session). The clock stops during that check, and if the engine cannot answer, the puzzle stays open.
- **Endgame.** One endgame puzzle in the same window, one move shorter (minimum 2). Must be solved.
- **Defence.** A `defensiveMove` puzzle, from the position after the setup move. The engine (500k nodes, 2 lines) checks it is holdable but not comfortable for the defender (-220 to +120) and prefers one with an only move (second line ≥ 120 cp worse). The player then plays 6 / 8 / 10 / 12 moves (base / from 1400 / 1800 / 2000) against Stockfish at 300k nodes, no clock. It is held while the evaluation stays above min(start, 0) − margin (200 / 150 / 100 cp below 1400 / from 1400 / from 1800); a draw or a mate by the defender also holds. On a collapse the move that held is shown.
- **Pass** with at most one tactic missed and the endgame and defence right. The exam ends as soon as it is decided. Giving up an item is a miss; leaving the exam half-way is a failed attempt. A failed level can be retaken after 3 days; puzzles used in earlier exams are not repeated.
- The highest passed level shows in Progreso. Descriptive only: it does not change the training format or the player's level.
