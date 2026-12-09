import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { Chess } from "chess.js";
import { Link } from "react-router-dom";
import { importManual, uploadManualGame } from "../api/gamesClient";
import type { ImportJob } from "../types/games";
import { formatErrorCode } from "../i18n/presenters";
import type { SupportedLocale } from "../i18n/types";
import { TechnicalDetails, TechnicalRow } from "./TechnicalDetails";
import { PlayBoard } from "./PlayBoard";
import {
  clearCurrentGame,
  discardPendingGame,
  flushPendingGames,
  isNetworkError,
  loadCurrentGame,
  loadPendingGames,
  PENDING_CHANGED_EVENT,
  queuePendingGame,
  saveCurrentGame,
  type ManualImportPayload,
  type ManualResult,
  type NotebookMetadata,
  type PendingGame,
} from "../storage/boardNotebook";
import {
  minutesToPgnTimeControl,
  pgnTimeControlToMinutes,
  localizeScoresheetRows,
  scoresheetRows,
  TIME_CONTROL_PRESETS,
  type ScoresheetRow,
} from "../domain/scoresheet";

const START = "rnbqkbnr/pppppppp/8/8/8/8/PPPPPPPP/RNBQKBNR w KQkq - 0 1";
const PRINT_ROWS_PER_COLUMN = 30;

function emptyMetadata(): NotebookMetadata {
  return {
    opponentName: "",
    date: new Date().toISOString().slice(0, 10),
    time: "",
    timeControl: "",
    ownRating: "",
    opponentRating: "",
    event: "",
    round: "",
    board: "",
    notes: "",
  };
}

function presetChoice(timeControl: string) {
  if (!timeControl) return "";
  return TIME_CONTROL_PRESETS.some((preset) => preset.value === timeControl) ? timeControl : "other";
}

export function ManualImport() {
  const { t, i18n } = useTranslation(["import", "common", "games", "technical", "errors"]);
  const locale = i18n.language as SupportedLocale;
  const [restored] = useState(() => loadCurrentGame());
  const [startingFen, setStartingFen] = useState(restored?.startingFen ?? START);
  const [fenInput, setFenInput] = useState("");
  const [moves, setMoves] = useState<string[]>(restored?.moves ?? []);
  const [cursor, setCursor] = useState(restored?.cursor ?? 0);
  const [result, setResult] = useState<ManualResult>(restored?.result ?? "*");
  const [playerColor, setPlayerColor] = useState<"white" | "black">(restored?.playerColor ?? "white");
  const [metadata, setMetadata] = useState<NotebookMetadata>(() => ({ ...emptyMetadata(), ...restored?.metadata }));
  const [tcChoice, setTcChoice] = useState(() => presetChoice(restored?.metadata.timeControl ?? ""));
  const [tcCustom, setTcCustom] = useState(() =>
    presetChoice(restored?.metadata.timeControl ?? "") === "other"
      ? pgnTimeControlToMinutes(restored!.metadata.timeControl) ?? ""
      : "",
  );
  const [error, setError] = useState("");
  const [saved, setSaved] = useState<ImportJob | null>(null);
  const [queued, setQueued] = useState(false);
  const [finished, setFinished] = useState(false);
  const [confirmingNew, setConfirmingNew] = useState(false);
  const [saving, setSaving] = useState(false);
  const [notice, setNotice] = useState("");
  const [live, setLive] = useState(false);
  const [online, setOnline] = useState(() => (typeof navigator === "undefined" ? true : navigator.onLine));
  const [pending, setPending] = useState<PendingGame[]>(() => loadPendingGames());
  const [autosaved, setAutosaved] = useState(Boolean(restored));
  const detailsRef = useRef<HTMLElement>(null);

  const game = useMemo(() => replay(startingFen, moves.slice(0, cursor)), [startingFen, moves, cursor]);
  const sanMoves = useMemo(() => replay(startingFen, moves).history(), [startingFen, moves]);
  const rows = useMemo(() => scoresheetRows(startingFen, sanMoves), [startingFen, sanMoves]);
  // What the player sees and prints uses the piece letters of their language; the saved PGN stays in English SAN.
  const displayRows = useMemo(() => localizeScoresheetRows(rows, i18n.language), [rows, i18n.language]);

  // Every change is kept on the device, so a locked screen, a closed tab or a lost signal never loses the game.
  useEffect(() => {
    if (finished) return;
    const pristine = !moves.length && startingFen === START && !metadata.opponentName && !metadata.event;
    if (pristine) return;
    setAutosaved(saveCurrentGame({ startingFen, moves, cursor, result, playerColor, metadata, updatedAt: new Date().toISOString() }));
  }, [finished, startingFen, moves, cursor, result, playerColor, metadata]);

  useEffect(() => {
    const refresh = () => setPending(loadPendingGames());
    const goOnline = () => setOnline(true);
    const goOffline = () => setOnline(false);
    window.addEventListener(PENDING_CHANGED_EVENT, refresh);
    window.addEventListener("online", goOnline);
    window.addEventListener("offline", goOffline);
    return () => {
      window.removeEventListener(PENDING_CHANGED_EVENT, refresh);
      window.removeEventListener("online", goOnline);
      window.removeEventListener("offline", goOffline);
    };
  }, []);

  // Keep the screen awake while the board is in use at the table.
  useEffect(() => {
    if (!live || typeof navigator === "undefined" || !("wakeLock" in navigator)) return;
    let lock: { release: () => Promise<void> } | null = null;
    let cancelled = false;
    const request = async () => {
      try {
        const next = await (navigator as Navigator & { wakeLock: { request: (type: "screen") => Promise<{ release: () => Promise<void> }> } }).wakeLock.request("screen");
        if (cancelled) void next.release();
        else lock = next;
      } catch {
        /* not allowed (battery saver, background tab): the board still works */
      }
    };
    const onVisible = () => {
      if (document.visibilityState === "visible") void request();
    };
    void request();
    document.addEventListener("visibilitychange", onVisible);
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVisible);
      void lock?.release().catch(() => undefined);
    };
  }, [live]);

  const onMove = useCallback(
    (from: string, to: string, promotion?: string) => {
      try {
        const current = replay(startingFen, moves.slice(0, cursor));
        const move = current.move({ from, to, promotion });
        if (!move) return false;
        const next = [...moves.slice(0, cursor), `${move.from}${move.to}${move.promotion ?? ""}`];
        setMoves(next);
        setCursor(next.length);
        setError("");
        return true;
      } catch {
        setError(formatErrorCode("illegalMoveManual", locale));
        return false;
      }
    },
    [startingFen, moves, cursor, locale],
  );

  const applyFen = () => {
    try {
      const next = new Chess(fenInput.trim()).fen();
      setStartingFen(next);
      setMoves([]);
      setCursor(0);
      setError("");
    } catch {
      setError(formatErrorCode("invalidFen", locale));
    }
  };

  const setTimeControlChoice = (choice: string) => {
    setTcChoice(choice);
    if (choice !== "other") setMetadata((current) => ({ ...current, timeControl: choice }));
    else setMetadata((current) => ({ ...current, timeControl: minutesToPgnTimeControl(tcCustom) ?? "" }));
  };

  const setCustomTimeControl = (text: string) => {
    setTcCustom(text);
    setMetadata((current) => ({ ...current, timeControl: minutesToPgnTimeControl(text) ?? "" }));
  };

  const payload = (draft: boolean): ManualImportPayload => ({
    startingFen,
    movesUci: moves,
    result,
    playerColor,
    draft,
    metadata: {
      ...metadata,
      whiteName: playerColor === "white" ? t("localPlayerName") : metadata.opponentName,
      blackName: playerColor === "black" ? t("localPlayerName") : metadata.opponentName,
      whiteRating: playerColor === "white" ? metadata.ownRating : metadata.opponentRating,
      blackRating: playerColor === "black" ? metadata.ownRating : metadata.opponentRating,
    },
  });

  const save = async (draft: boolean) => {
    if (saving) return;
    setError("");
    setNotice("");
    setSaving(true);
    const body = payload(draft);
    try {
      const job = draft ? await importManual(body) : await uploadManualGame(body);
      setSaved(job);
      if (!draft) {
        setFinished(true);
        clearCurrentGame();
      }
    } catch (cause) {
      if (!draft && isNetworkError(cause) && queuePendingGame(body)) {
        setQueued(true);
        setFinished(true);
        clearCurrentGame();
        setPending(loadPendingGames());
        return;
      }
      // A draft without signal needs no upload: the game in progress is already kept on this device.
      if (draft && isNetworkError(cause) && autosaved) {
        setNotice(t("draftKeptOffline"));
        return;
      }
      const code = cause instanceof Error && !isNetworkError(cause) ? cause.message : "";
      setError(code ? formatErrorCode(code, locale) : t("errors:manualImportSaveFailed"));
    } finally {
      setSaving(false);
    }
  };

  const startNewGame = () => {
    clearCurrentGame();
    setStartingFen(START);
    setFenInput("");
    setMoves([]);
    setCursor(0);
    setResult("*");
    setMetadata((current) => ({ ...emptyMetadata(), event: current.event, timeControl: current.timeControl, ownRating: current.ownRating }));
    setSaved(null);
    setQueued(false);
    setFinished(false);
    setConfirmingNew(false);
    setError("");
    setAutosaved(false);
  };

  const uploadPending = async () => {
    await flushPendingGames(uploadManualGame);
    setPending(loadPendingGames());
  };

  const finishLive = () => {
    setLive(false);
    requestAnimationFrame(() => detailsRef.current?.scrollIntoView({ behavior: "smooth", block: "start" }));
  };

  const customInvalid = tcChoice === "other" && tcCustom.trim() !== "" && !minutesToPgnTimeControl(tcCustom);

  return (
    <div className={`page manual-import${live ? " manual-live" : ""}`}>
      <div className="page-head">
        <p className="eyebrow">{t("manualEyebrow")}</p>
        <h1>{t("manualPageTitle")}</h1>
        {!live && <p className="muted">{t("manualPageLead")}</p>}
      </div>
      {!online && (
        <p className="card offline-banner" role="status" data-testid="offline-banner">
          {t("offlineBanner")}
        </p>
      )}
      {error && (
        <p className="card import-error" role="alert">
          {error}
        </p>
      )}
      {notice && !error && (
        <p className="card offline-banner" role="status" data-testid="draft-offline">
          {notice}
        </p>
      )}
      {pending.length > 0 && !live && (
        <section className="card pending-panel" data-testid="pending-games">
          <h2>{t("pendingTitle")}</h2>
          <p>{t("pendingCount", { count: pending.length })}</p>
          {pending.filter((item) => item.error).map((item) => (
            <p key={item.id} className="small">
              {item.payload.metadata.opponentName || "—"} · {item.payload.metadata.date}: {t("pendingRefused", { error: item.error })}{" "}
              <button type="button" className="btn ghost" onClick={() => { discardPendingGame(item.id); setPending(loadPendingGames()); }}>
                {t("discard")}
              </button>
            </p>
          ))}
          <button type="button" className="btn" disabled={!online} onClick={() => void uploadPending()}>
            {t("uploadNow")}
          </button>
        </section>
      )}
      {(saved || queued) && !live && (
        <section className="card success-panel">
          <h2>{queued ? t("queuedTitle") : t("gameSaved")}</h2>
          <p>{queued ? t("queuedBody") : saved?.summary.newCanonicalGames ? t("gameCreatedNew") : t("gameAlreadyInLibrary")}</p>
          <div className="actions">
            {saved && (
              <Link className="btn primary" to="/games">
                {t("openLibrary")}
              </Link>
            )}
            {saved && exportedGameId(saved) && (
              <a className="btn" href={`/api/games/${exportedGameId(saved)}/pgn`} download>
                {t("games:exportPgn")}
              </a>
            )}
            <button type="button" className="btn" onClick={() => window.print()}>
              {t("printScoresheet")}
            </button>
            {finished && (
              <button type="button" className="btn" onClick={startNewGame}>
                {t("newGame")}
              </button>
            )}
          </div>
        </section>
      )}
      <div className="manual-grid">
        <section className="card board-panel">
          <div className="live-toolbar">
            {live ? (
              <button type="button" className="btn primary" onClick={finishLive}>
                {t("liveModeExit")}
              </button>
            ) : (
              <button type="button" className="btn primary" disabled={finished} onClick={() => setLive(true)} data-testid="live-mode">
                {t("liveMode")}
              </button>
            )}
            {autosaved && !finished && (
              <span className="small muted" data-testid="autosaved">
                ✓ {t("autosaved")}
              </span>
            )}
          </div>
          {live && <p className="small muted">{t("liveModeLead")}</p>}
          <div data-testid="manual-board" className="manual-board-frame">
            <PlayBoard fen={game.fen()} orientation={playerColor} disabled={finished} onMove={onMove} />
          </div>
          <div className="ply-controls">
            <button className="btn" disabled={cursor === 0} onClick={() => setCursor(0)} aria-label="⏮">
              ⏮
            </button>
            <button className="btn" disabled={cursor === 0 || finished} onClick={() => setCursor((value) => value - 1)}>
              {t("undoMove")}
            </button>
            <span className="mono" data-testid="ply-counter">
              {cursor} / {moves.length}
            </span>
            <button className="btn" disabled={cursor === moves.length} onClick={() => setCursor((value) => value + 1)}>
              {t("redoMove")}
            </button>
            <button className="btn" disabled={cursor === moves.length} onClick={() => setCursor(moves.length)} aria-label="⏭">
              ⏭
            </button>
          </div>
          <h2 className="scoresheet-heading">{t("scoresheetHeading")}</h2>
          <Scoresheet rows={displayRows} cursor={cursor} onSelect={setCursor} emptyText={t("noMovesYet")} numberLabel={t("moveNumber")} whiteLabel={t("common:white")} blackLabel={t("common:black")} />
        </section>
        {!live && (
          <section className="card" ref={detailsRef}>
            <h2>{t("positionAndMetadata")}</h2>
            <div className="form-grid">
              <label className="field">
                <span>{t("myColor")}</span>
                <select value={playerColor} onChange={(event) => setPlayerColor(event.target.value as "white" | "black")}>
                  <option value="white">{t("common:white")}</option>
                  <option value="black">{t("common:black")}</option>
                </select>
              </label>
              <label className="field">
                <span>{t("result")}</span>
                <select value={result} onChange={(event) => setResult(event.target.value as ManualResult)}>
                  <option value="*">{t("games:unfinished")}</option>
                  <option value="1-0">1-0</option>
                  <option value="0-1">0-1</option>
                  <option value="1/2-1/2">½-½</option>
                </select>
              </label>
              <Field label={t("opponent")} value={metadata.opponentName} set={(value) => setMetadata({ ...metadata, opponentName: value })} />
              <Field label={t("date")} type="date" value={metadata.date} set={(value) => setMetadata({ ...metadata, date: value })} />
              <Field label={t("optionalTime")} type="time" value={metadata.time} set={(value) => setMetadata({ ...metadata, time: value })} />
              <label className="field">
                <span>{t("timeControl")}</span>
                <select value={tcChoice} onChange={(event) => setTimeControlChoice(event.target.value)}>
                  <option value="">{t("timeControlUnset")}</option>
                  {TIME_CONTROL_PRESETS.map((preset) => (
                    <option key={preset.value} value={preset.value}>
                      {preset.label}
                    </option>
                  ))}
                  <option value="other">{t("timeControlOther")}</option>
                </select>
              </label>
              {tcChoice === "other" && (
                <label className="field">
                  <span>{t("timeControlCustom")}</span>
                  <input className="input mono" inputMode="numeric" aria-label={t("timeControlCustom")} value={tcCustom} onChange={(event) => setCustomTimeControl(event.target.value)} />
                  {customInvalid && <span className="small import-error">{t("timeControlCustomInvalid")}</span>}
                </label>
              )}
              <Field label={t("myRating")} value={metadata.ownRating} set={(value) => setMetadata({ ...metadata, ownRating: value })} />
              <Field label={t("opponentRating")} value={metadata.opponentRating} set={(value) => setMetadata({ ...metadata, opponentRating: value })} />
              <Field label={t("event")} value={metadata.event} set={(value) => setMetadata({ ...metadata, event: value })} />
              <Field label={t("round")} value={metadata.round} set={(value) => setMetadata({ ...metadata, round: value })} />
              <Field label={t("boardNumber")} value={metadata.board} set={(value) => setMetadata({ ...metadata, board: value })} />
            </div>
            <label className="field">
              <span>{t("notesDuplicateHint")}</span>
              <textarea className="textarea" value={metadata.notes} onChange={(event) => setMetadata({ ...metadata, notes: event.target.value })} />
            </label>
            <div className="actions">
              <button type="button" className="btn" disabled={finished || saving} onClick={() => void save(true)}>
                {t("saveDraft")}
              </button>
              <button type="button" className="btn primary" disabled={finished || saving || !moves.length || result === "*"} onClick={() => void save(false)}>
                {saving ? t("savingGame") : t("confirmGame")}
              </button>
              <button type="button" className="btn" disabled={!moves.length} onClick={() => window.print()}>
                {t("printScoresheet")}
              </button>
              {!finished && (moves.length > 0 || confirmingNew) && (
                confirmingNew ? (
                  <span className="confirm-new" role="group" aria-label={t("newGameConfirm")}>
                    <span className="small">{t("newGameConfirm")}</span>
                    <button type="button" className="btn danger" onClick={startNewGame}>
                      {t("newGameConfirmYes")}
                    </button>
                    <button type="button" className="btn ghost" onClick={() => setConfirmingNew(false)}>
                      {t("common:cancel")}
                    </button>
                  </span>
                ) : (
                  <button type="button" className="btn ghost" onClick={() => setConfirmingNew(true)}>
                    {t("newGame")}
                  </button>
                )
              )}
            </div>
            <details className="small">
              <summary>{t("optionalStartFen")}</summary>
              <label className="field">
                <span>{t("optionalStartFen")}</span>
                <input className="input mono" value={fenInput} onChange={(event) => setFenInput(event.target.value)} placeholder={t("standardStartPlaceholder")} />
              </label>
              <div className="actions">
                <button className="btn" disabled={!fenInput.trim() || finished} onClick={applyFen}>
                  {t("useStartPosition")}
                </button>
                <button
                  className="btn ghost"
                  disabled={finished}
                  onClick={() => {
                    setStartingFen(START);
                    setFenInput("");
                    setMoves([]);
                    setCursor(0);
                  }}
                >
                  {t("standardPosition")}
                </button>
              </div>
              <TechnicalDetails>
                <TechnicalRow label={t("technical:fen")} value={startingFen} />
              </TechnicalDetails>
            </details>
          </section>
        )}
      </div>
      <PrintableScoresheet
        rows={displayRows}
        title={t("printTitle")}
        fields={[
          [t("event"), metadata.event],
          [t("date"), metadata.date],
          [t("round"), metadata.round],
          [t("boardNumber"), metadata.board],
          [t("common:white"), playerColor === "white" ? t("localPlayerName") : metadata.opponentName],
          [t("common:black"), playerColor === "black" ? t("localPlayerName") : metadata.opponentName],
          [t("timeControl"), pgnTimeControlToMinutes(metadata.timeControl) ?? metadata.timeControl],
          [t("result"), result === "*" ? "" : result.replace("1/2-1/2", "½-½")],
        ]}
        numberLabel={t("moveNumber")}
        whiteLabel={t("common:white")}
        blackLabel={t("common:black")}
        signaturesLabel={t("printSignatures")}
      />
    </div>
  );
}

function Scoresheet({
  rows,
  cursor,
  onSelect,
  emptyText,
  numberLabel,
  whiteLabel,
  blackLabel,
}: {
  rows: ScoresheetRow[];
  cursor: number;
  onSelect: (ply: number) => void;
  emptyText: string;
  numberLabel: string;
  whiteLabel: string;
  blackLabel: string;
}) {
  const activeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    activeRef.current?.scrollIntoView({ block: "nearest" });
  }, [cursor, rows.length]);
  if (!rows.length) return <p className="small muted">{emptyText}</p>;
  const cell = (value: ScoresheetRow["white"]) =>
    value ? (
      <button type="button" ref={cursor === value.ply ? activeRef : undefined} className={cursor === value.ply ? "active-ply" : ""} onClick={() => onSelect(value.ply)}>
        {value.san}
      </button>
    ) : (
      "…"
    );
  return (
    <div className="scoresheet-scroll">
      <table className="scoresheet" data-testid="scoresheet">
        <thead>
          <tr>
            <th scope="col">{numberLabel}</th>
            <th scope="col">{whiteLabel}</th>
            <th scope="col">{blackLabel}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.number}>
              <th scope="row">{row.number}</th>
              <td>{cell(row.white)}</td>
              <td>{row.black ? cell(row.black) : ""}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** Only visible when printing (or saving as PDF): a classic two-column scoresheet with 30 moves per column. */
function PrintableScoresheet({
  rows,
  title,
  fields,
  numberLabel,
  whiteLabel,
  blackLabel,
  signaturesLabel,
}: {
  rows: ScoresheetRow[];
  title: string;
  fields: Array<[string, string]>;
  numberLabel: string;
  whiteLabel: string;
  blackLabel: string;
  signaturesLabel: string;
}) {
  const firstNumber = rows[0]?.number ?? 1;
  const total = Math.max(PRINT_ROWS_PER_COLUMN * 2, Math.ceil(rows.length / PRINT_ROWS_PER_COLUMN) * PRINT_ROWS_PER_COLUMN);
  const byNumber = new Map(rows.map((row) => [row.number, row]));
  const numbers = Array.from({ length: total }, (_, index) => firstNumber + index);
  const columns: number[][] = [];
  for (let index = 0; index < numbers.length; index += PRINT_ROWS_PER_COLUMN) columns.push(numbers.slice(index, index + PRINT_ROWS_PER_COLUMN));
  return (
    <section className="print-scoresheet" aria-hidden="true">
      <h1>{title}</h1>
      <dl className="print-fields">
        {fields.map(([label, value]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{value}</dd>
          </div>
        ))}
      </dl>
      <div className="print-columns">
        {columns.map((column) => (
          <table key={column[0]}>
            <thead>
              <tr>
                <th>{numberLabel}</th>
                <th>{whiteLabel}</th>
                <th>{blackLabel}</th>
              </tr>
            </thead>
            <tbody>
              {column.map((number) => {
                const row = byNumber.get(number);
                return (
                  <tr key={number}>
                    <th>{number}</th>
                    <td>{row?.white?.san ?? (row ? "…" : "")}</td>
                    <td>{row?.black?.san ?? ""}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        ))}
      </div>
      <div className="print-signatures">
        <span>{signaturesLabel}</span>
        <span>{whiteLabel}: ______________________</span>
        <span>{blackLabel}: ______________________</span>
      </div>
    </section>
  );
}

function replay(fen: string, moves: string[]) {
  const chess = new Chess(fen);
  for (const uci of moves) chess.move({ from: uci.slice(0, 2), to: uci.slice(2, 4), promotion: uci[4] });
  return chess;
}

function exportedGameId(job: ImportJob) {
  const checkpoint = job.checkpoint;
  if (!checkpoint || typeof checkpoint !== "object" || !("importedGameIds" in checkpoint)) return null;
  const ids = (checkpoint as { importedGameIds?: unknown }).importedGameIds;
  return Array.isArray(ids) && typeof ids[0] === "string" ? ids[0] : null;
}

function Field({
  label,
  value,
  set,
  type = "text",
}: {
  label: string;
  value: string;
  set: (value: string) => void;
  type?: string;
}) {
  return (
    <label className="field">
      <span>{label}</span>
      <input className="input" type={type} aria-label={label} value={value} onChange={(event) => set(event.target.value)} />
    </label>
  );
}
