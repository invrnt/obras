"use client";

import { useEffect, useMemo, useRef, useState } from "react";

import { Icon } from "@/components/public/app/icons";
import { Sheet } from "@/components/public/app/ui";
import { getAudioTracks } from "@/lib/script-model";
import type { PublicPlayDetail } from "@/lib/types";

import "./scenes.css";

function formatTime(seconds: number) {
  if (!Number.isFinite(seconds) || seconds < 0) return "0:00";
  const whole = Math.floor(seconds);
  const minutes = Math.floor(whole / 60);
  const rest = whole % 60;
  return `${minutes}:${rest.toString().padStart(2, "0")}`;
}

export function TracksSheet({ open, onClose, play }: { open: boolean; onClose: () => void; play: PublicPlayDetail }) {
  const tracks = useMemo(() => getAudioTracks(play.markdown), [play.markdown]);
  const audioRef = useRef<HTMLAudioElement>(null);

  const [currentIndex, setCurrentIndex] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const [currentTime, setCurrentTime] = useState(0);
  const [duration, setDuration] = useState(0);
  const [cached, setCached] = useState<Record<string, boolean>>({});

  const current = currentIndex !== null ? (tracks[currentIndex] ?? null) : null;

  // Pause when the sheet closes.
  useEffect(() => {
    if (!open) audioRef.current?.pause();
  }, [open]);

  // Which tracks are already in the offline cache.
  useEffect(() => {
    if (!open || tracks.length === 0 || typeof caches === "undefined") return;
    let cancelled = false;
    void Promise.all(
      tracks.map((track) =>
        caches
          .match(track.src)
          .then((response) => [track.src, Boolean(response)] as const)
          .catch(() => [track.src, false] as const),
      ),
    ).then((entries) => {
      if (!cancelled) setCached(Object.fromEntries(entries));
    });
    return () => {
      cancelled = true;
    };
  }, [open, tracks]);

  const savedCount = tracks.filter((track) => cached[track.src]).length;

  const selectTrack = (index: number) => {
    const audio = audioRef.current;
    const track = tracks[index];
    if (!audio || !track) return;
    if (index === currentIndex) {
      if (audio.paused) void audio.play().catch(() => undefined);
      else audio.pause();
      return;
    }
    setCurrentIndex(index);
    setCurrentTime(0);
    setDuration(0);
    audio.src = track.src;
    void audio.play().catch(() => undefined);
  };

  const togglePlay = () => {
    const audio = audioRef.current;
    if (!audio || !current) return;
    if (audio.paused) void audio.play().catch(() => undefined);
    else audio.pause();
  };

  const seekTo = (seconds: number) => {
    const audio = audioRef.current;
    if (!audio || !current) return;
    const max = Number.isFinite(audio.duration) ? audio.duration : duration;
    const next = Math.max(0, Math.min(max || 0, seconds));
    audio.currentTime = next;
    setCurrentTime(next);
  };

  return (
    <>
      <audio
        ref={audioRef}
        preload="metadata"
        className="e-tr-audio"
        onTimeUpdate={(event) => setCurrentTime(event.currentTarget.currentTime)}
        onLoadedMetadata={(event) => setDuration(event.currentTarget.duration)}
        onDurationChange={(event) => setDuration(event.currentTarget.duration)}
        onPlay={() => setPlaying(true)}
        onPause={() => setPlaying(false)}
        onEnded={() => setPlaying(false)}
      />
      <Sheet open={open} onClose={onClose} title="Pistas de la obra" className="e-tr-sheet">
        <p className="e-tr-subtitle">{play.title}</p>

        {tracks.length === 0 ? (
          <p className="e-lead e-tr-empty">Esta obra todavía no tiene pistas de audio.</p>
        ) : (
          <>
            {current ? (
              <section className="e-tr-now" aria-label="Sonando ahora">
                <div className="e-tr-nowHead">
                  <span className="e-tr-nowIcon" aria-hidden="true">
                    <Icon name="music" size={22} />
                  </span>
                  <span className="e-tr-nowText">
                    <span className="e-tr-nowEyebrow">{playing ? "Sonando ahora" : "En pausa"}</span>
                    <span className="e-disp e-tr-nowTitle">{current.label}</span>
                    {current.detail ? <span className="e-tr-nowDetail">{current.detail}</span> : null}
                  </span>
                </div>

                <div className="e-tr-progress">
                  <input
                    className="e-tr-range"
                    type="range"
                    min={0}
                    max={Number.isFinite(duration) && duration > 0 ? duration : 0}
                    step={0.1}
                    value={Math.min(currentTime, Number.isFinite(duration) ? duration : currentTime)}
                    aria-label="Posición"
                    aria-valuetext={`${formatTime(currentTime)} de ${formatTime(duration)}`}
                    onChange={(event) => seekTo(Number(event.target.value))}
                  />
                  <div className="e-tr-times">
                    <span>{formatTime(currentTime)}</span>
                    <span>{formatTime(duration)}</span>
                  </div>
                </div>

                <div className="e-tr-controls">
                  <button
                    type="button"
                    className="e-tr-ctl"
                    aria-label="Retroceder 5 segundos"
                    onClick={() => seekTo(currentTime - 5)}
                  >
                    <Icon name="rewind" size={20} />
                    <span aria-hidden="true">5 s</span>
                  </button>
                  <button
                    type="button"
                    className="e-tr-play"
                    aria-label={playing ? "Pausar" : "Reproducir"}
                    onClick={togglePlay}
                  >
                    <Icon name={playing ? "pause" : "play"} size={28} />
                  </button>
                  <button
                    type="button"
                    className="e-tr-ctl"
                    aria-label="Adelantar 5 segundos"
                    onClick={() => seekTo(currentTime + 5)}
                  >
                    <Icon name="forwardTime" size={20} />
                    <span aria-hidden="true">5 s</span>
                  </button>
                </div>

                <div className="e-tr-saved">
                  {cached[current.src] ? (
                    <span className="e-chip e-chip--ok">
                      <Icon name="check" size={14} />
                      Guardada en el teléfono
                    </span>
                  ) : (
                    <span className="e-chip">Sin descargar</span>
                  )}
                </div>
              </section>
            ) : null}

            <div className="e-tr-listHead">
              <h3 className="e-eyebrow">Todas las pistas</h3>
              <span className="e-tr-count">
                {savedCount} de {tracks.length} guardadas
              </span>
            </div>

            <ul className="e-tr-list">
              {tracks.map((track, index) => {
                const isCurrent = index === currentIndex;
                const isPlaying = isCurrent && playing;
                return (
                  <li key={track.src}>
                    <button
                      type="button"
                      className={`e-tr-row ${isCurrent ? "is-current" : ""}`}
                      aria-current={isCurrent ? "true" : undefined}
                      aria-label={`${isPlaying ? "Pausar" : "Reproducir"} pista ${index + 1}, ${track.label}${
                        cached[track.src] ? ", guardada" : ""
                      }`}
                      onClick={() => selectTrack(index)}
                    >
                      <span className="e-tr-num" aria-hidden="true">
                        {index + 1}
                      </span>
                      <span className="e-tr-text">
                        <span className="e-tr-name">{track.label}</span>
                        {track.sectionTitle || isPlaying ? (
                          <span className="e-tr-meta">
                            {[track.sectionTitle, isPlaying ? "sonando" : null].filter(Boolean).join(" · ")}
                          </span>
                        ) : null}
                      </span>
                      {cached[track.src] ? (
                        <span className="e-tr-ok" aria-hidden="true">
                          <Icon name="check" size={14} />
                        </span>
                      ) : null}
                      <span className="e-tr-rowPlay" aria-hidden="true">
                        <Icon name={isPlaying ? "pause" : "play"} size={18} />
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </Sheet>
    </>
  );
}
