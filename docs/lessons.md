# Complete lessons

A lesson teaches one technique from start to finish. The first is king and pawn against king: key squares and the
opposition (`/lessons/opposition`).

| Part | What happens |
|---|---|
| Starting point | Three positions with no feedback, to compare with the test later |
| Learn | Key squares, opposition, a model win, a model defence, and three near-identical positions where the idea changes |
| Practise | Eight exercises: 2 with full help, 3 with hints on request, 3 with none. An unaided failure adds two new exercises on the same idea |
| Test | From 7 days after practice: six new positions, no help, results only at the end. Passing takes 5. A failed test returns to practice on what failed and sets a new date |

- **Results are exact.** `shared/lessons/kpk.js` solves every king and pawn against king position, so any move that keeps
  the result is right. Stockfish is not used. The tests check the number of wins against the published count.
- **Say the result, then play it.** Without full help the player first says win or draw, then plays the side that proves
  it: queening the pawn, or holding for eight moves. The opponent picks the reply that leaves the fewest right answers.
- **New positions.** Exercises never repeat a position the player had to answer or saw in the teaching part; mirror
  images and swapped colours count as the same position.
- State is stored under `lessons` in the daily store. Lessons do not change mastery, level or the validation ledger.
- The 7 days, the 5 out of 6 and the number of exercises are starting choices, not measured ones (`LESSON_RULES`).
