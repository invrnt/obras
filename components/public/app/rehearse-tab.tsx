"use client";

import { useCallback, useEffect, useMemo, useState, useSyncExternalStore, type ReactNode } from "react";

import { Icon } from "@/components/public/app/icons";
import { useStoredState } from "@/components/public/app/hooks";
import { actorLabel, getMyLines, type MyLine } from "@/lib/script-model";
import type { PublicPlayDetail } from "@/lib/types";

import "./rehearse.css";

const SEGMENT_LIMIT = 40;

type Reveal = { key: string; words: number; full: boolean };
const HIDDEN: Reveal = { key: "", words: 0, full: false };

const noopSubscribe = () => () => {};

function useSpeechSupported() {
  return useSyncExternalStore(
    noopSubscribe,
    () => typeof window !== "undefined" && "speechSynthesis" in window && "SpeechSynthesisUtterance" in window,
    () => false,
  );
}

function pickSpanishVoice(): SpeechSynthesisVoice | null {
  try {
    const voices = window.speechSynthesis.getVoices();
    return (
      voices.find((voice) => voice.lang.toLowerCase() === "es-419") ??
      voices.find((voice) => voice.lang.toLowerCase().startsWith("es-") && voice.lang.toLowerCase() !== "es-es") ??
      voices.find((voice) => voice.lang.toLowerCase() === "es-es") ??
      voices.find((voice) => voice.lang.toLowerCase().startsWith("es")) ??
      null
    );
  } catch {
    return null;
  }
}

/** Next index after `from` (wrapping) whose line passes the filter; `from` itself only as a last resort; -1 if none. */
function findNext(lines: MyLine[], from: number, accept: (line: MyLine) => boolean): number {
  const total = lines.length;
  for (let step = 1; step <= total; step += 1) {
    const index = (from + step) % total;
    if (accept(lines[index])) return index;
  }
  return -1;
}

function formatSpeaker(speaker: string | null): string | null {
  if (!speaker) return null;
  const trimmed = speaker.trim();
  return trimmed.length > 0 ? trimmed : null;
}

export function RehearseTab({
  play,
  actorId,
  onChooseActor,
}: {
  play: PublicPlayDetail;
  actorId: string;
  onChooseActor: () => void;
}) {
  if (!actorId) {
    return (
      <RehearseShell>
        <div className="e-rh-empty">
          <span className="e-rh-emptyIcon" aria-hidden="true">
            <Icon name="mic" size={28} />
          </span>
          <h1 className="e-h2">Elige tu personaje para ensayar tus líneas</h1>
          <p className="e-lead">Te mostramos el pie de cada intervención y tú dices tu línea de memoria.</p>
          <button type="button" className="e-rh-btn e-rh-btn--gold" onClick={onChooseActor}>
            <Icon name="user" size={20} />
            Elegir personaje
          </button>
        </div>
      </RehearseShell>
    );
  }

  return <RehearseDrill key={`${play.id}:${actorId}`} play={play} actorId={actorId} />;
}

function RehearseShell({ children }: { children: ReactNode }) {
  return (
    <div className="e-rh">
      <div className="e-column e-screen e-screen--tabs e-rh-screen">{children}</div>
    </div>
  );
}

function RehearseDrill({ play, actorId }: { play: PublicPlayDetail; actorId: string }) {
  const lines = useMemo(() => {
    try {
      return getMyLines(play.markdown, play.assignments, actorId);
    } catch {
      return [];
    }
  }, [play.markdown, play.assignments, actorId]);

  const actor = play.actors.find((item) => item.id === actorId) ?? null;
  const myLabel = actor ? actorLabel(actor) : "Tú";

  const [knownList, setKnownList] = useStoredState<string[]>(`rehearse:${play.id}:${actorId}`, []);
  const [storedPos, setStoredPos] = useStoredState<number>(`rehearse-pos:${play.id}:${actorId}`, 0);
  const [pendingOnly, setPendingOnly] = useStoredState<boolean>("rehearse-pending-only", false);

  const [reveal, setReveal] = useState<Reveal>(HIDDEN);
  const [confirmReset, setConfirmReset] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const speechSupported = useSpeechSupported();

  const lineKeys = useMemo(() => new Set(lines.map((line) => line.key)), [lines]);
  const known = useMemo(
    () => new Set((Array.isArray(knownList) ? knownList : []).filter((key) => lineKeys.has(key))),
    [knownList, lineKeys],
  );

  const total = lines.length;
  const knownCount = known.size;
  const allKnown = total > 0 && knownCount >= total;

  // Current position: stored index (clamped); with "pending only", skip forward to the first pending line.
  const currentIndex = useMemo(() => {
    if (total === 0) return -1;
    const base = Number.isInteger(storedPos) && storedPos >= 0 && storedPos < total ? storedPos : 0;
    if (!pendingOnly || allKnown || !known.has(lines[base].key)) return base;
    for (let step = 0; step < total; step += 1) {
      const index = (base + step) % total;
      if (!known.has(lines[index].key)) return index;
    }
    return base;
  }, [allKnown, known, lines, pendingOnly, storedPos, total]);

  const current = currentIndex >= 0 ? lines[currentIndex] : null;

  const stopSpeaking = useCallback(() => {
    if (!speechSupported) return;
    try {
      window.speechSynthesis.cancel();
    } catch {
      // ignore
    }
    setSpeaking(false);
  }, [speechSupported]);

  useEffect(() => {
    return () => {
      try {
        if (typeof window !== "undefined" && "speechSynthesis" in window) window.speechSynthesis.cancel();
      } catch {
        // ignore
      }
    };
  }, []);

  const goTo = useCallback(
    (index: number) => {
      stopSpeaking();
      setReveal(HIDDEN);
      setConfirmReset(false);
      if (index >= 0) setStoredPos(index);
    },
    [setStoredPos, stopSpeaking],
  );

  const markKnown = () => {
    if (!current) return;
    const nextKnown = new Set(known);
    nextKnown.add(current.key);
    setKnownList(Array.from(nextKnown));
    const next = findNext(lines, currentIndex, (line) => !pendingOnly || !nextKnown.has(line.key));
    goTo(next >= 0 ? next : currentIndex);
  };

  const markRepeat = () => {
    if (!current) return;
    const nextKnown = new Set(known);
    nextKnown.delete(current.key);
    if (nextKnown.size !== known.size) setKnownList(Array.from(nextKnown));
    const next = findNext(lines, currentIndex, (line) => !pendingOnly || !nextKnown.has(line.key));
    goTo(next >= 0 ? next : currentIndex);
  };

  const resetAll = () => {
    setKnownList([]);
    goTo(0);
  };

  const speakCue = () => {
    if (!speechSupported || !current?.cue) return;
    try {
      const synth = window.speechSynthesis;
      if (speaking) {
        stopSpeaking();
        return;
      }
      synth.cancel();
      const utterance = new SpeechSynthesisUtterance(current.cue.text);
      const voice = pickSpanishVoice();
      if (voice) utterance.voice = voice;
      utterance.lang = voice?.lang ?? "es-419";
      utterance.rate = 0.95;
      utterance.onend = () => setSpeaking(false);
      utterance.onerror = () => setSpeaking(false);
      setSpeaking(true);
      synth.speak(utterance);
    } catch {
      setSpeaking(false);
    }
  };

  if (total === 0) {
    return (
      <RehearseShell>
        <RehearseHeader title={play.title} />
        <div className="e-rh-empty">
          <span className="e-rh-emptyIcon" aria-hidden="true">
            <Icon name="script" size={28} />
          </span>
          <h1 className="e-h2">Tu personaje no tiene líneas asignadas todavía.</h1>
          <p className="e-lead">Cuando la dirección te asigne líneas, aparecerán aquí para que las ensayes.</p>
        </div>
      </RehearseShell>
    );
  }

  const chips = (
    <div className="e-rh-chips">
      <button
        type="button"
        className={`e-rh-chip${pendingOnly ? " is-on" : ""}`}
        aria-pressed={pendingOnly}
        onClick={() => {
          setPendingOnly(!pendingOnly);
          setReveal(HIDDEN);
        }}
      >
        <span className={`e-rh-chipDot${pendingOnly ? " is-on" : ""}`} aria-hidden="true">
          {pendingOnly ? <Icon name="check" size={11} strokeWidth={3.5} /> : null}
        </span>
        Solo las que no me sé
      </button>
      <button
        type="button"
        className="e-rh-chip"
        aria-expanded={confirmReset}
        aria-controls="e-rh-confirm"
        onClick={() => setConfirmReset((open) => !open)}
      >
        <Icon name="refresh" size={18} />
        Reiniciar
      </button>
    </div>
  );

  const confirm = confirmReset ? (
    <div className="e-rh-confirm" id="e-rh-confirm" role="group" aria-label="Confirmar reinicio">
      <p className="e-rh-confirmText">¿Borrar tu progreso y volver a la primera línea?</p>
      <div className="e-rh-confirmActions">
        <button type="button" className="e-rh-btn e-rh-btn--outline e-rh-btn--small" onClick={() => setConfirmReset(false)}>
          Cancelar
        </button>
        <button type="button" className="e-rh-btn e-rh-btn--danger e-rh-btn--small" onClick={resetAll}>
          Sí, reiniciar
        </button>
      </div>
    </div>
  ) : null;

  if (allKnown) {
    return (
      <RehearseShell>
        <RehearseHeader title={play.title} />
        <Progress lines={lines} known={known} currentIndex={-1} />
        <section className="e-rh-done" aria-live="polite">
          <span className="e-rh-doneIcon" aria-hidden="true">
            <Icon name="check" size={26} strokeWidth={2.6} />
          </span>
          <h1 className="e-h2">Te sabes todas tus líneas</h1>
          <p className="e-lead">
            {total === 1 ? "Repasaste tu línea." : `Repasaste tus ${total} líneas.`} Vuelve a empezar cuando quieras
            mantenerlas frescas.
          </p>
          <button type="button" className="e-rh-btn e-rh-btn--gold" onClick={resetAll}>
            <Icon name="repeat" size={20} />
            Empezar de nuevo
          </button>
        </section>
      </RehearseShell>
    );
  }

  if (!current) return <RehearseShell>{null}</RehearseShell>;

  const cueSpeaker = formatSpeaker(current.cue?.speaker ?? null);
  const mySpeaker = formatSpeaker(current.speaker) ?? myLabel;
  const words = current.text.split(/\s+/).filter(Boolean);
  const activeReveal = reveal.key === current.key ? reveal : HIDDEN;
  const fullyRevealed = activeReveal.full || activeReveal.words >= words.length;
  const shownWords = fullyRevealed ? words.length : activeReveal.words;

  return (
    <RehearseShell>
      <RehearseHeader
        title={current.sectionTitle ?? play.title}
        count={
          <span className="e-rh-count">
            {currentIndex + 1} de {total}
          </span>
        }
      />
      <Progress lines={lines} known={known} currentIndex={currentIndex} />

      <section className="e-rh-cue" aria-label="Tu pie">
        <div className="e-rh-cueHead">
          <span className="e-rh-who">
            {current.cue ? cueSpeaker ?? "Antes de ti" : null}
            <span className="e-rh-cueTag">TU PIE</span>
          </span>
          {speechSupported && current.cue ? (
            <button
              type="button"
              className={`e-rh-speak${speaking ? " is-on" : ""}`}
              aria-label="Escuchar el pie"
              aria-pressed={speaking}
              onClick={speakCue}
            >
              <Icon name="speaker" size={20} />
            </button>
          ) : null}
        </div>
        {current.cue ? (
          <p className="e-rh-script">{current.cue.text}</p>
        ) : (
          <p className="e-rh-script e-rh-script--first">Empiezas tú</p>
        )}
      </section>

      <section className="e-rh-mine" aria-label="Tu línea">
        <span className="e-rh-who e-rh-who--mine">
          {mySpeaker}
          <span className="e-rh-meTag">TÚ</span>
        </span>

        {fullyRevealed ? (
          <p className="e-rh-script e-rh-script--mine" aria-live="polite">
            {current.text}
          </p>
        ) : (
          <div className="e-rh-hidden">
            {shownWords > 0 ? (
              <p className="e-rh-script e-rh-script--mine" aria-live="polite">
                <span>{words.slice(0, shownWords).join(" ")}</span>{" "}
                <span className="e-rh-blur" aria-hidden="true">
                  {words.slice(shownWords).join(" ")}
                </span>
              </p>
            ) : (
              <>
                <p className="e-rh-script e-rh-script--mine e-rh-blur" aria-hidden="true">
                  {current.text}
                </p>
                <div className="e-rh-revealLayer">
                  <button
                    type="button"
                    className="e-rh-revealBtn"
                    onClick={() => setReveal({ key: current.key, words: words.length, full: true })}
                  >
                    <Icon name="eye" size={20} strokeWidth={2.2} />
                    Toca para ver tu línea
                  </button>
                </div>
              </>
            )}
          </div>
        )}

        <div className="e-rh-mineFoot">
          {fullyRevealed ? (
            <span className="e-rh-hint">¿Te la sabías?</span>
          ) : (
            <>
              <span className="e-rh-hint">Dila en voz alta primero</span>
              <div className="e-rh-mineActions">
                {shownWords > 0 ? (
                  <button
                    type="button"
                    className="e-rh-link"
                    onClick={() => setReveal({ key: current.key, words: words.length, full: true })}
                  >
                    Ver todo
                  </button>
                ) : null}
                <button
                  type="button"
                  className="e-rh-link"
                  onClick={() =>
                    setReveal({
                      key: current.key,
                      words: Math.min(words.length, shownWords + 1),
                      full: shownWords + 1 >= words.length,
                    })
                  }
                >
                  <Icon name="eye" size={16} />
                  {shownWords === 0 ? "Ver la primera palabra" : "Otra palabra"}
                </button>
              </div>
            </>
          )}
        </div>
      </section>

      {chips}
      {confirm}

      <div className="e-rh-actions">
        <button type="button" className="e-rh-btn e-rh-btn--outline" onClick={markRepeat}>
          <Icon name="repeat" size={20} />
          Repasar
        </button>
        <button type="button" className="e-rh-btn e-rh-btn--ok" onClick={markKnown}>
          <Icon name="check" size={20} strokeWidth={2.6} />
          Me la sé
        </button>
      </div>
    </RehearseShell>
  );
}

function RehearseHeader({ title, count }: { title: string; count?: ReactNode }) {
  return (
    <header className="e-rh-head">
      <div className="e-rh-headText">
        <span className="e-rh-eyebrow">Ensayar</span>
        <span className="e-rh-title">{title}</span>
      </div>
      {count}
    </header>
  );
}

function Progress({ lines, known, currentIndex }: { lines: MyLine[]; known: Set<string>; currentIndex: number }) {
  const total = lines.length;
  const knownCount = lines.reduce((sum, line) => sum + (known.has(line.key) ? 1 : 0), 0);
  const pending = total - knownCount;
  const label =
    currentIndex >= 0
      ? `Progreso: ${knownCount} ${knownCount === 1 ? "línea sabida" : "líneas sabidas"}, vas en la ${currentIndex + 1} de ${total}`
      : `Progreso: ${knownCount} de ${total} líneas sabidas`;

  return (
    <div className="e-rh-progress">
      {total > SEGMENT_LIMIT ? (
        <div className="e-rh-bar" role="img" aria-label={label}>
          <span className="e-rh-barFill" style={{ width: `${(knownCount / total) * 100}%` }} />
          {currentIndex >= 0 ? (
            <span className="e-rh-barNow" style={{ left: `${((currentIndex + 0.5) / total) * 100}%` }} />
          ) : null}
        </div>
      ) : (
        <div className="e-rh-segs" role="img" aria-label={label}>
          {lines.map((line, index) => (
            <span
              key={`${line.key}-${index}`}
              className={`e-rh-seg${known.has(line.key) ? " is-ok" : ""}${index === currentIndex ? " is-now" : ""}`}
            />
          ))}
        </div>
      )}
      <div className="e-rh-legend" aria-hidden="true">
        <span>
          <i className="e-rh-key e-rh-key--ok" />
          {knownCount} me la sé
        </span>
        {currentIndex >= 0 ? (
          <span>
            <i className="e-rh-key e-rh-key--now" />
            Ahora
          </span>
        ) : null}
        <span>
          <i className="e-rh-key" />
          {pending} por repasar
        </span>
      </div>
    </div>
  );
}
