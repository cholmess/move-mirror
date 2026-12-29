/**
 * Builds shared/lessons/material-positions.json: positions for the material-safety lesson.
 * Games come from a weak Stockfish playing itself, so nobody's games are used. A position is kept only when the board
 * facts (attackers and defenders) and a strong Stockfish search over every legal move agree on the answer.
 * Usage: STOCKFISH_PATH=... node scripts/build-material-lesson.mjs <seed> <seconds> <out.json> [target per group] [families]
 *        node scripts/build-material-lesson.mjs merge <out.json> <part.json>...
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import { Chess } from "chess.js";
import { FAMILIES, NONE, decoys, factsFor, howLeft, passTurnFen, poisoned, threatened, toMove } from "../shared/lessons/material.js";
import { seededRandom } from "../shared/lessons/opposition.js";

const BAD = 150;      // the wrong answer has to cost at least this much, in centipawns against the best move
const FAIL = 170;     // and a move fails the exercise from here, so that one near the line is given as good
const FINE = 80;      // a "nothing happens" answer has to cost less than this
const MAX_EVAL = 350; // the game is still being played
const NODES = 1_000_000;

if (process.argv[2] === "merge") {
  const [out, ...parts] = process.argv.slice(3);
  const seen = new Set(); const groups = {};
  for (const p of parts.flatMap((f) => JSON.parse(fs.readFileSync(f, "utf8")))) {
    if (seen.has(p.fen)) continue; seen.add(p.fen); (groups[`${p.family}-${p.answer === NONE}`] ??= []).push(p);
  }
  const rows = Object.values(groups).flatMap((g) => g.slice(0, 40));
  fs.writeFileSync(out, `[\n${rows.map((r) => JSON.stringify(r)).join(",\n")}\n]\n`);
  console.log(Object.fromEntries(Object.entries(groups).map(([k, g]) => [k, g.length])));
  process.exit(0);
}

const [seed, seconds, out, target = "16", only = ""] = process.argv.slice(2);
const random = seededRandom(Number(seed)); const until = Date.now() + Number(seconds) * 1000;

function engine() {
  const p = spawn(process.env.STOCKFISH_PATH ?? "stockfish", []); let buf = ""; let waiting = null; let lines = [];
  p.stdout.on("data", (d) => { buf += d; const parts = buf.split("\n"); buf = parts.pop(); for (const l of parts) { lines.push(l); if (waiting && waiting.test(l)) { const w = waiting; waiting = null; void w; done(lines); } } });
  let done = () => {};
  const ask = (cmd, re) => new Promise((r) => { lines = []; waiting = re; done = r; p.stdin.write(`${cmd}\n`); });
  return { send: (c) => p.stdin.write(`${c}\n`), ask, quit: () => p.kill() };
}
const weak = engine(); const strong = engine();
strong.send("setoption name Hash value 128");

async function weakMove(fen, skill) {
  weak.send(`setoption name Skill Level value ${skill}`); weak.send(`position fen ${fen}`);
  return (await weak.ask("go depth 3", /^bestmove/)).at(-1).split(" ")[1];
}
/** Score of every legal move, best first, with the opponent's answer. */
async function judge(fen, multiPv, nodes = NODES) {
  strong.send("ucinewgame"); strong.send(`setoption name MultiPV value ${multiPv}`); strong.send(`position fen ${fen}`);
  const best = new Map(); 
  for (const l of await strong.ask(`go nodes ${nodes}`, /^bestmove/)) {
    const m = l.match(/ multipv (\d+) score (cp|mate) (-?\d+) (?!.*bound).* pv (.+)$/); if (!m) continue;
    const pv = m[4].trim().split(" "); best.set(Number(m[1]), { uci: pv[0], reply: pv[1] ?? null, cp: m[2] === "cp" ? Number(m[3]) : Math.sign(Number(m[3]) || -1) * 10_000 });
  }
  return [...best.values()].sort((a, b) => b.cp - a.cp);
}

const rows = []; const count = {};
const group = (family, answer) => `${family}-${answer === NONE}`;
const full = (family, answer) => (only && !only.split(",").includes(family)) || (count[group(family, answer)] ?? 0) >= Number(target);

/** Board facts first: cheap, and they decide the answer. Returns the candidate exercises of a position. */
function candidates(fen, playedNext) {
  const chess = new Chess(fen); if (chess.inCheck() || chess.moves().length < 12) return [];
  const list = []; const mine = chess.turn(); const danger = threatened(fen);
  if (!danger || !danger.clean) return [];
  if (danger.squares.length === 1) list.push({ family: "threat", answer: danger.squares[0] });
  if (!danger.squares.length && decoys(fen, mine).length >= 1) list.push({ family: "threat", answer: NONE });
  const win = factsFor("take", fen);
  if (win.clean && win.squares.length === 1 && !danger.squares.length) list.push({ family: "take", answer: win.squares[0] });
  if (win.clean && !win.squares.length && poisoned(fen).length) list.push({ family: "take", answer: NONE });
  if (!danger.squares.length && !win.squares.length) {
    // The move the weak player chose, or any move of a piece that stops guarding another one.
    const drops = [];
    for (const m of chess.moves({ verbose: true })) {
      const uci = `${m.from}${m.to}${m.promotion ?? ""}`; const played = uci === playedNext;
      if (!played && (m.piece === "k" || m.captured || full("leave", "a1"))) continue;
      const left = factsFor("leave", fen, uci);
      if (!left.clean || left.check || left.squares.length > 1) continue;
      if (left.squares.length && (played || howLeft(fen, uci, left.squares[0]) !== "walked_in")) drops.push({ family: "leave", answer: left.squares[0], idea: uci });
      if (!left.squares.length && played && decoys(m.after, mine).length) list.push({ family: "leave", answer: NONE, idea: uci });
    }
    if (drops.length) list.push(drops[Math.floor(random() * drops.length)]);
  }
  // The group with fewest positions so far goes first.
  const have = (c) => count[group(c.family, c.answer)] ?? 0;
  return list.filter((c) => !full(c.family, c.answer)).sort((a, b) => have(a) - have(b));
}

async function check(fen, c) {
  /** The part of the test below that needs one search only. */
  const agrees = (all) => {
    const top = all[0].cp; const loss = (uci) => top - (all.find((m) => m.uci === uci)?.cp ?? -99_999);
    if (c.family !== "take" && Math.abs(top) > MAX_EVAL) return false;
    if (c.family === "leave") return c.answer === NONE ? loss(c.idea) <= FINE : loss(c.idea) >= BAD;
    if (c.family === "take" && c.answer !== NONE) return all[0].uci.slice(2, 4) === c.answer;
    return true;
  };
  const quick = await judge(fen, 2, 60_000);
  if (!quick.length || Math.abs(quick[0].cp) > MAX_EVAL + 500) return null;
  const legal = new Chess(fen).moves().length;
  if (!agrees(await judge(fen, legal, 150_000))) return null; // cheap look first
  const all = await judge(fen, legal);
  if (all.length < legal || !agrees(all)) return null;
  const top = all[0].cp; const loss = (uci) => top - (all.find((m) => m.uci === uci)?.cp ?? -99_999);
  const bad = all.filter((m) => top - m.cp >= FAIL); const good = all.filter((m) => top - m.cp < FAIL);
  if (c.family === "threat") {
    if (Math.abs(top) > MAX_EVAL) return null;
    const pass = await judge(passTurnFen(fen), 1); if (!pass.length) return null;
    const cost = top + pass[0].cp;
    if (c.answer === NONE ? cost > FINE : cost < BAD || good.length > legal * 0.5) return null;
  } else if (c.family === "take") {
    const other = all.find((m) => m.uci.slice(2, 4) !== c.answer);
    if (c.answer === NONE) {
      if (Math.abs(top) > MAX_EVAL) return null;
      const lure = poisoned(fen).filter((p) => loss(p.uci) >= BAD); if (!lure.length) return null;
      // The best move must not win something the count misses.
      const still = all.find((m) => !new Chess(fen).move(toMove(m.uci)).captured); if (!still || top - still.cp > FINE) return null;
    } else if (all[0].uci.slice(2, 4) !== c.answer || !other || top - other.cp < BAD || Math.abs(other.cp) > MAX_EVAL) return null;
  } else {
    if (Math.abs(top) > MAX_EVAL) return null;
    if (c.answer === NONE ? loss(c.idea) > FINE : loss(c.idea) < BAD) return null;
    if (c.answer !== NONE && all.find((m) => m.uci === c.idea).reply?.slice(2, 4) !== c.answer) return null; // Stockfish takes the same piece
  }
  return { best: all[0].uci, bad: Object.fromEntries(bad.map((m) => [m.uci, m.reply])) };
}

while (Date.now() < until && FAMILIES.some((f) => !full(f, NONE) || !full(f, "a1"))) {
  const chess = new Chess(); const skill = Math.floor(random() * 5);
  for (let i = 0; i < 6; i++) { const m = chess.moves(); chess.move(m[Math.floor(random() * m.length)]); if (chess.isGameOver()) break; }
  let kept = 0; let last = null; const usedAt = [];
  while (!chess.isGameOver() && chess.history().length < 90 && kept < 3 && Date.now() < until) {
    const fen = chess.fen(); const next = await weakMove(fen, skill); const ply = chess.history().length;
    if (ply >= 10 && last && (!usedAt.length || ply - usedAt.at(-1) > 12)) {
      const list = candidates(fen, next); const c = list[0];
      if (c) {
        const verdict = await check(fen, c);
        if (verdict) { rows.push({ family: c.family, fen, last, answer: c.answer, ...(c.idea ? { idea: c.idea } : {}), ...verdict }); count[group(c.family, c.answer)] = (count[group(c.family, c.answer)] ?? 0) + 1; kept++; usedAt.push(ply); fs.writeFileSync(out, JSON.stringify(rows)); }
      }
    }
    if (!next || next === "(none)") break;
    chess.move(toMove(next)); last = next;
  }
}
console.log(seed, count); weak.quit(); strong.quit();
