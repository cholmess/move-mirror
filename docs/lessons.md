# Complete lessons

A lesson teaches one thing from start to finish, instead of only testing it. There are two:

- `/lessons/opposition`: king and pawn against king, key squares and the opposition.
- `/lessons/material`: leaving no loose pieces. What do they threaten, is it really free, what does my move leave behind.

| Part | What happens |
|---|---|
| Starting point | One position per idea with no feedback, to compare with the test later |
| Learn | The idea, worked examples and three near-identical positions where the answer changes |
| Practise | Exercises with full help, then hints on request, then none. An unaided failure adds two new exercises on the same idea |
| Test | From 7 days after practice: three new positions per idea, no help, results only at the end |

**Each idea is passed on its own**, with 2 of 3. What is passed stays passed; only the ideas that failed go back to
practice and to a new, shorter test 7 days later.

## Shared base and lessons

`server/lessons/service.mjs` holds what lessons share: parts, order of help, the test by ideas, time spent per day.
A lesson (`server/lessons/opposition.mjs`, `material.mjs`) provides:

| Field | Meaning |
|---|---|
| `id`, `rules`, `ideas`, `learnSteps`, `practice` | Name, version and rough minutes, the ideas judged apart, teaching steps, practice plan |
| `pick(specs, { items, random })` | A new position for each spec, never one already in `items` |
| `needsAnswer`, `validAnswer`, `isRight`, `endsWithAnswer` | The question before moving |
| `play(item, uci)` | `{ mistake }` or `{ changes, done }` |
| `prepare`, `maxHint`, `nextHint` | The opponent's first move, and the hints |
| `show`, `showAnswered`, `explain` | What the page may see before answering, after it, and once feedback is allowed |

On the page, `src/components/LessonView.tsx` is the shared part and `src/components/lessons/` has one exercise per
lesson. Texts are in the `lessons` locale files, under the lesson's id.

## Where "right" comes from

- **Opposition:** `shared/lessons/kpk.js` solves every king and pawn against king position. Any move that keeps the result
  is right. The opponent picks the reply that leaves the fewest right answers.
- **Material:** `shared/lessons/material-positions.json`, built by `scripts/build-material-lesson.mjs` from games a weak
  Stockfish plays against itself. A position is kept only when counting attackers and defenders gives one answer and a
  Stockfish search over every legal move agrees. A move fails from 1.7 pawns worse than the best one.
- **Your own mistakes** are used in the practice of the material lesson when they fit, never in the starting point or
  the test. There only the move you played was checked by Stockfish; the others are judged by counting.

## In the day's training

`shared/lessons/plan.js` chooses at most one lesson: material first for someone who lost or missed at least 3 pieces in
the last 4 weeks (or whose games we do not know), otherwise opposition. Someone who is not losing pieces is not offered
the material lesson. A second lesson only starts while the first waits for its test.

A day's part is about 10 minutes and **replaces** part of the daily cards: once the player has worked on a lesson that
day, the session is built shorter. Long calculation is not recommended on the same day. Choosing the cards instead gives
the full session and leaves the lesson for another day.

The weekly plan shows which ideas were passed, apart from the rates that come from real games. Lessons do not change
pattern mastery, level or the validation ledger. State is stored under `lessons` in the daily store.

The 7 days, 2 of 3, 10 minutes and the number of exercises are starting choices, not measured ones.
