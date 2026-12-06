/**
 * Only one audio/video plays at a time: when any media element starts, pause the others.
 * `play` does not bubble, so listen in the capture phase on the document. Returns a cleanup.
 */
export function initExclusiveMedia(): () => void {
  const onPlay = (event: Event) => {
    const started = event.target;
    if (!(started instanceof HTMLMediaElement)) return;
    document.querySelectorAll<HTMLMediaElement>("audio, video").forEach((media) => {
      if (media !== started && !media.paused) media.pause();
    });
  };
  document.addEventListener("play", onPlay, true);
  return () => document.removeEventListener("play", onPlay, true);
}
