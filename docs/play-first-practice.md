# Play-first practice

The primary experience is now playing chess, with help on demand. `/` offers mistakes from the player's games, an opponent from a position or a complete game, and closed-position practice. `/train` immediately accepts a legal board move. There is no compulsory reasoning form. `/coach` and `/train/guided` preserve the optional structured tools.

## Learning loop

- An existing evidence-based selector chooses a position from the player's games.
- A move is checked by the existing engine evaluator. Acceptable alternatives remain valid.
- Feedback can show the opponent's verified reply on the board, or demonstrate the reference move.
- The player may retry, move to another position, or continue that exact position against the opponent.
- Requested sparring hints return a legal move from engine analysis of the current position. This is a candidate, not a claim that it is the only valid move or a complete strategic explanation.
- Finished sparring reviews expose positions that can be replayed against the opponent.

## The sparring opponent (`sparring-policy-v2`)

- **Quality first.** Candidates come from Stockfish (six lines). Only moves within the style's loss limit are eligible. A move that hangs a rook or queen is rejected, judged by playing out the exchanges; an even trade is allowed.
- **Threats** (`shared/sparring/threats.js`) are found by passing the player's turn: mate in one, or a capture or promotion that wins at least the exchange. A quiet move can therefore create one, and a plain capture does not count. Deeper combinations are not detected, and when the move gives check only the check counts.
- **Weaknesses.** The session stores up to three recurrent mistakes from the player's analysed games, the most pressing first, and prefers moves that practise them: lost pieces, forcing replies, missed captures, closed centres and endgames. Missed mates are not practised, because a good opponent does not allow them. With no recurrent mistake it plays the forcing-reply lesson.
- **Trade-off.** 40 centipawns of quality weigh as much as one point of practice value. When no eligible move practises anything, the engine's first move is played.
- **Review.** Only moves that asked something of the player count as problems to solve. A move the engine could not check counts neither for nor against the player.

## Evidence boundaries

Direct practice attempts persist and support exercise selection. They do not qualify the historical structured CCT intervention. Assisted attempts persist but do not increase independent mastery or completion. General closed-position sessions do not update the defensive weakness profile.

The new closed-center positions are general exercises. They are not diagnosed weaknesses of this player. The general opponent uses the engine's best quality-eligible candidate instead of secretly applying the defensive pressure policy. Full games do not guarantee a particular pawn structure or attack.

## Remaining product work

The existing personal exercise bank is still centered on the forcing-reply pattern. It does not yet cover every recurring strategic mistake. Strategic plan explanations, additional personal patterns and a calibrated opponent need actual teaching content and evidence. Engine suggestions alone do not provide those explanations. This change makes practice playable and removes compulsory data entry; it does not establish learning effectiveness.

## Verification

Use `npm run games:migrate` when setting up a fresh checkout; historical import integration tests require those generated local files. Run `npm test`, `npm run build`, `npm run i18n:check` and the play-first Playwright suite. Its live-engine test requires Stockfish; the UI tests use controlled API replies. `E2E_BROWSER_PATH` optionally selects an installed Chromium executable.
