"use client";

import Link from "next/link";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { Icon } from "@/components/public/app/icons";
import type { ReadingPrefs } from "@/components/public/app/hooks";
import { MarkdownArticle } from "@/components/shared/markdown-article";
import { STORAGE_KEY_PREFIX } from "@/lib/constants";
import { parseSections, pickSceneLevel } from "@/lib/script-model";
import type { PublicPlayDetail } from "@/lib/types";

import "./reader.css";

type ReaderTabProps = {
  play: PublicPlayDetail;
  actorId: string;
  prefs: ReadingPrefs;
  jump: { sectionIndex: number; nonce: number } | null;
  onSectionChange: (sectionIndex: number | null) => void;
  onOpenSettings: () => void;
  onOpenScenes: () => void;
  floatingExtra?: ReactNode;
};

/** Jumps already performed, per play, so a remount (tab switch) restores the scroll instead of re-jumping. */
const handledJumpNonce = new Map<string, number>();

function scrollStorageKey(playId: string) {
  return `${STORAGE_KEY_PREFIX}:reader-scroll:${playId}`;
}

function prefersReducedMotion() {
  return typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

/** The "scene level": deepest heading level with at least two headings. */

function collectHeadings(article: HTMLElement): HTMLElement[] {
  return Array.from(article.querySelectorAll<HTMLElement>("h1, h2, h3, h4")).filter(
    (heading) => !heading.closest(".voteBlock"),
  );
}

function collectLineBlocks(article: HTMLElement): HTMLElement[] {
  const blocks: HTMLElement[] = [];
  const seen = new Set<HTMLElement>();
  for (const mark of Array.from(article.querySelectorAll<HTMLElement>("mark.actor-highlight"))) {
    const block = mark.closest<HTMLElement>("p, li, td, blockquote");
    // Only spoken lines count (assigned stage directions / cues stay highlighted but aren't "lines").
    if (block?.matches(".script-direction, .script-cue, .script-pending")) continue;
    if (block && article.contains(block) && !seen.has(block)) {
      seen.add(block);
      blocks.push(block);
    }
  }
  return blocks;
}

export function ReaderTab({
  play,
  actorId,
  prefs,
  jump,
  onSectionChange,
  onOpenSettings,
  onOpenScenes,
  floatingExtra,
}: ReaderTabProps) {
  const headerRef = useRef<HTMLElement>(null);
  const articleRef = useRef<HTMLDivElement>(null);
  const progressRef = useRef<HTMLDivElement>(null);
  const headingsRef = useRef<HTMLElement[]>([]);
  const blocksRef = useRef<HTMLElement[]>([]);
  const lastScrollRef = useRef(0);
  const reportedSectionRef = useRef<number | null | undefined>(undefined);
  const navLockRef = useRef<number | null>(null);
  const flashTimerRef = useRef<number | null>(null);
  const onSectionChangeRef = useRef(onSectionChange);

  const [currentSection, setCurrentSection] = useState<number | null>(null);
  const [lineCount, setLineCount] = useState(0);
  const [lineIndex, setLineIndex] = useState(0);

  useEffect(() => {
    onSectionChangeRef.current = onSectionChange;
  }, [onSectionChange]);

  const sections = useMemo(
    () => parseSections(play.markdown, play.assignments, actorId || undefined),
    [play.markdown, play.assignments, actorId],
  );
  const sceneLevel = useMemo(() => pickSceneLevel(sections), [sections]);
  const scenes = useMemo(
    () => (sceneLevel === null ? [] : sections.filter((section) => section.level === sceneLevel)),
    [sections, sceneLevel],
  );

  const currentScenePosition = useMemo(() => {
    if (currentSection === null) return -1;
    let position = -1;
    scenes.forEach((scene, index) => {
      if (scene.index <= currentSection) position = index;
    });
    return position;
  }, [scenes, currentSection]);
  const currentScene = currentScenePosition >= 0 ? scenes[currentScenePosition] : null;

  const headerBottom = useCallback(() => headerRef.current?.getBoundingClientRect().bottom ?? 0, []);

  /** Reads layout and updates progress bar, current section and current line. */
  const measure = useCallback(() => {
    const hb = headerBottom();
    const scrollY = window.scrollY;
    lastScrollRef.current = scrollY;

    const max = document.documentElement.scrollHeight - window.innerHeight;
    const ratio = max > 0 ? Math.min(1, Math.max(0, scrollY / max)) : 0;
    if (progressRef.current) progressRef.current.style.transform = `scaleX(${ratio})`;

    // Section at the top.
    let section: number | null = null;
    const headings = headingsRef.current;
    for (let index = 0; index < headings.length; index += 1) {
      if (headings[index].getBoundingClientRect().top <= hb + 8) section = index;
      else break;
    }
    if (section !== reportedSectionRef.current) {
      reportedSectionRef.current = section;
      setCurrentSection(section);
      onSectionChangeRef.current(section);
    }

    // Current "my line".
    const blocks = blocksRef.current;
    if (!blocks.length) return;
    const lock = navLockRef.current;
    if (lock !== null && blocks[lock]) {
      const rect = blocks[lock].getBoundingClientRect();
      if (rect.bottom > hb && rect.top < window.innerHeight) {
        setLineIndex(lock);
        return;
      }
      navLockRef.current = null;
    }
    let current = blocks.findIndex((block) => block.getBoundingClientRect().top >= hb - 4);
    if (current < 0) current = blocks.length - 1;
    setLineIndex(current);
  }, [headerBottom]);

  // Collect headings / line blocks after each render of the article (and whenever its DOM changes).
  useEffect(() => {
    const root = articleRef.current;
    if (!root) return;
    let frame = 0;
    const refresh = () => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(() => {
        headingsRef.current = collectHeadings(root);
        const blocks = collectLineBlocks(root);
        blocksRef.current = blocks;
        if (navLockRef.current !== null && navLockRef.current >= blocks.length) navLockRef.current = null;
        setLineCount(blocks.length);
        measure();
      });
    };
    refresh();
    const observer = new MutationObserver(refresh);
    observer.observe(root, { childList: true, subtree: true });
    return () => {
      observer.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [measure, actorId, play.markdown]);

  // Scroll / resize tracking (rAF throttled).
  useEffect(() => {
    let frame = 0;
    let queued = false;
    const onScroll = () => {
      lastScrollRef.current = window.scrollY;
      if (queued) return;
      queued = true;
      frame = requestAnimationFrame(() => {
        queued = false;
        measure();
      });
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    window.addEventListener("resize", onScroll);
    return () => {
      window.removeEventListener("scroll", onScroll);
      window.removeEventListener("resize", onScroll);
      cancelAnimationFrame(frame);
    };
  }, [measure]);

  const scrollToHeading = useCallback(
    (sectionIndex: number) => {
      const root = articleRef.current;
      if (!root) return;
      const heading = collectHeadings(root)[sectionIndex];
      if (!heading) return;
      const top = heading.getBoundingClientRect().top + window.scrollY - headerBottom() - 4;
      window.scrollTo({ top: Math.max(0, top), behavior: "auto" });
    },
    [headerBottom],
  );

  // Jump requests; otherwise restore the saved scroll on mount.
  const playId = play.id;
  const jumpNonce = jump?.nonce ?? null;
  const jumpIndex = jump?.sectionIndex ?? null;
  const mountedRef = useRef(false);
  useEffect(() => {
    const firstRun = !mountedRef.current;
    mountedRef.current = true;
    if (jumpNonce !== null && jumpIndex !== null && handledJumpNonce.get(playId) !== jumpNonce) {
      handledJumpNonce.set(playId, jumpNonce);
      navLockRef.current = null;
      requestAnimationFrame(() => scrollToHeading(jumpIndex));
      return;
    }
    if (!firstRun) return;
    try {
      const saved = Number(window.sessionStorage.getItem(scrollStorageKey(playId)));
      if (Number.isFinite(saved) && saved > 0) {
        requestAnimationFrame(() => window.scrollTo({ top: saved, behavior: "auto" }));
      }
    } catch {
      // sessionStorage unavailable: start at the top.
    }
  }, [jumpNonce, jumpIndex, playId, scrollToHeading]);

  // Save the scroll position when the tab unmounts.
  useLayoutEffect(() => {
    return () => {
      try {
        window.sessionStorage.setItem(scrollStorageKey(playId), String(Math.round(lastScrollRef.current)));
      } catch {
        // ignore
      }
    };
  }, [playId]);

  useEffect(
    () => () => {
      if (flashTimerRef.current !== null) window.clearTimeout(flashTimerRef.current);
    },
    [],
  );

  const goToLine = useCallback((direction: 1 | -1) => {
    const blocks = blocksRef.current;
    if (!blocks.length) return;
    const hb = headerBottom();
    let target: number;
    const lock = navLockRef.current;
    if (lock !== null) {
      target = lock + direction;
    } else {
      const first = blocks.findIndex((block) => block.getBoundingClientRect().top >= hb - 4);
      if (first < 0) {
        target = direction === 1 ? blocks.length : blocks.length - 1;
      } else if (direction === 1) {
        // If the first visible line is still far down the screen, go to it; otherwise to the following one.
        const top = blocks[first].getBoundingClientRect().top;
        target = top > hb + (window.innerHeight - hb) * 0.4 ? first : first + 1;
      } else {
        target = first - 1;
      }
    }
    if (target < 0 || target >= blocks.length) return;
    const block = blocks[target];
    navLockRef.current = target;
    setLineIndex(target);
    block.scrollIntoView({ block: "center", behavior: prefersReducedMotion() ? "auto" : "smooth" });
    block.classList.remove("e-rd-flash");
    block.getBoundingClientRect(); // restart the flash animation
    block.classList.add("e-rd-flash");
    if (flashTimerRef.current !== null) window.clearTimeout(flashTimerRef.current);
    flashTimerRef.current = window.setTimeout(() => {
      block.classList.remove("e-rd-flash");
      flashTimerRef.current = null;
    }, 1400);
  }, [headerBottom]);

  const showPill = Boolean(actorId) && lineCount > 0;
  const shownLine = Math.min(lineIndex, Math.max(0, lineCount - 1)) + 1;

  return (
    <div
      className="e-rd"
      data-directions={prefs.showDirections ? undefined : "hidden"}
      data-dim={prefs.dimOthers && actorId ? "on" : undefined}
    >
      <header ref={headerRef} className="e-rd-header">
        <div className="e-column e-rd-headerRow">
          <Link href="/obras" className="e-iconBtn" aria-label="Mis obras">
            <Icon name="back" size={22} />
          </Link>
          <button type="button" className="e-rd-sceneBtn" onClick={onOpenScenes}>
            {currentScene ? (
              <span className="e-rd-sceneCount">
                Sección {currentScenePosition + 1} de {scenes.length}
              </span>
            ) : null}
            <span className="e-rd-sceneTitle">
              <span className="e-rd-sceneTitleText">{currentScene ? currentScene.title : play.title}</span>
              <Icon name="chevronDown" size={16} />
            </span>
          </button>
          <button
            type="button"
            className="e-iconBtn e-rd-aa"
            aria-label="Ajustes de lectura"
            onClick={onOpenSettings}
          >
            Aa
          </button>
        </div>
        <div className="e-rd-progress" aria-hidden="true">
          <div ref={progressRef} className="e-rd-progressFill" />
        </div>
      </header>

      <div className="e-column">
        <div ref={articleRef} className="e-rd-article">
          <MarkdownArticle
            key={actorId || "all"}
            markdown={play.markdown}
            assignments={play.assignments}
            activeActorId={actorId}
            playId={play.id}
            actors={play.actors}
          />
        </div>
      </div>

      {floatingExtra || showPill ? (
        <div className="e-floating">
          {floatingExtra}
          {showPill ? (
            <div className="e-shrink e-rd-pill">
              <button
                type="button"
                className="e-rd-pillBtn"
                aria-label="Mi línea anterior"
                onClick={() => goToLine(-1)}
              >
                <Icon name="chevronUp" size={20} strokeWidth={2.2} />
              </button>
              <span className="e-rd-pillText">
                <span className="e-rd-pillDot" aria-hidden="true" />
                Mi línea {shownLine} de {lineCount}
              </span>
              <button
                type="button"
                className="e-rd-pillBtn e-rd-pillBtn--next"
                aria-label="Mi línea siguiente"
                onClick={() => goToLine(1)}
              >
                <Icon name="chevronDown" size={20} strokeWidth={2.2} />
              </button>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
