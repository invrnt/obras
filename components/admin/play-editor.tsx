"use client";

import {
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  useTransition,
} from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import ReactMarkdown from "react-markdown";
import rehypeRaw from "rehype-raw";
import remarkGfm from "remark-gfm";

import {
  createActorAction,
  deleteActorAction,
  deleteAssignmentAction,
  saveAssignmentAction,
  setPlayActiveAction,
  setPlayHiddenAction,
  setPlayPublishedAction,
  updateActorNameAction,
} from "@/app/admin/actions";
import { FileUploadControl } from "@/components/admin/file-upload-control";
import { SelectionContextMenu } from "@/components/admin/selection-context-menu";
import { Icon, type IconName } from "@/components/public/app/icons";
import { MarkdownArticle } from "@/components/shared/markdown-article";
import { markdownContentComponents } from "@/components/shared/markdown-content";
import { ADMIN_PANEL_PATH } from "@/lib/constants";
import { actorLabel, getMyLines, initials, parseSections, splitActorName } from "@/lib/script-model";
import type { ActorSummary, AdminPlayDetail, AssignmentSummary } from "@/lib/types";
import { insertAtSelection } from "@/lib/utils";

import "@/components/public/app/reader.css";
import "./editor.css";

type PlayEditorProps = {
  play: AdminPlayDetail;
};

type SelectionState = {
  startOffset: number;
  endOffset: number;
  selectedText: string;
};

type SelectionMenuState = SelectionState & {
  left: number;
  top: number;
  placement: "top" | "bottom";
  arrowOffset: number;
};

type LeftTab = "cast" | "fragments" | "votes";

type ToastState = {
  id: number;
  message: string;
  kind: "ok" | "error";
};

const mirrorProperties = [
  "boxSizing",
  "width",
  "fontFamily",
  "fontSize",
  "fontWeight",
  "fontStyle",
  "letterSpacing",
  "textTransform",
  "wordSpacing",
  "textIndent",
  "lineHeight",
  "paddingTop",
  "paddingRight",
  "paddingBottom",
  "paddingLeft",
  "borderTopWidth",
  "borderRightWidth",
  "borderBottomWidth",
  "borderLeftWidth",
] as const;

const MENU_HALF_WIDTH = 190;

function getTextareaSelectionAnchor(
  textarea: HTMLTextAreaElement,
  offset: number,
): Pick<SelectionMenuState, "left" | "top" | "placement" | "arrowOffset"> {
  const textareaRect = textarea.getBoundingClientRect();
  const computedStyle = window.getComputedStyle(textarea);
  const mirror = document.createElement("div");
  const marker = document.createElement("span");

  for (const property of mirrorProperties) {
    mirror.style[property] = computedStyle[property];
  }

  mirror.style.position = "absolute";
  mirror.style.visibility = "hidden";
  mirror.style.whiteSpace = "pre-wrap";
  mirror.style.overflowWrap = "break-word";
  mirror.style.wordBreak = "break-word";
  mirror.style.overflow = "hidden";
  mirror.style.top = `${textareaRect.top + window.scrollY - textarea.scrollTop}px`;
  mirror.style.left = `${textareaRect.left + window.scrollX - textarea.scrollLeft}px`;
  mirror.style.width = `${textarea.clientWidth}px`;
  mirror.textContent = textarea.value.slice(0, offset);
  marker.textContent = "​";
  mirror.append(marker);
  document.body.append(mirror);

  const markerRect = marker.getBoundingClientRect();
  mirror.remove();
  const placement: SelectionMenuState["placement"] = markerRect.top < 260 ? "bottom" : "top";
  const half = Math.min(MENU_HALF_WIDTH, (window.innerWidth - 24) / 2);
  const rawLeft = Math.min(Math.max(markerRect.left, 18), window.innerWidth - 18);
  const left = Math.min(Math.max(rawLeft, half + 12), window.innerWidth - half - 12);

  return {
    left,
    top: placement === "top" ? markerRect.top - 10 : markerRect.bottom + 10,
    placement,
    arrowOffset: Math.max(-half + 18, Math.min(half - 18, rawLeft - left)),
  };
}

/** Vertical position (px, from the textarea's content top incl. padding) of a character offset. */
function getTextareaOffsetTop(textarea: HTMLTextAreaElement, offset: number) {
  const computedStyle = window.getComputedStyle(textarea);
  const mirror = document.createElement("div");
  const marker = document.createElement("span");

  for (const property of mirrorProperties) {
    mirror.style[property] = computedStyle[property];
  }

  mirror.style.position = "absolute";
  mirror.style.visibility = "hidden";
  mirror.style.whiteSpace = "pre-wrap";
  mirror.style.overflowWrap = "break-word";
  mirror.style.wordBreak = "break-word";
  mirror.style.top = "0px";
  mirror.style.left = "-9999px";
  mirror.style.width = `${textarea.clientWidth}px`;
  mirror.style.height = "auto";
  mirror.textContent = textarea.value.slice(0, offset);
  marker.textContent = "​";
  mirror.append(marker);
  document.body.append(mirror);

  const top = marker.offsetTop;
  mirror.remove();
  return top;
}

/** Where an assignment sits in the current Markdown (mirrors the reader's highlight resolution). */
function resolveAssignmentRange(markdown: string, assignment: AssignmentSummary) {
  const startOffset = Math.max(0, Math.min(assignment.startOffset, markdown.length));
  const endOffset = Math.max(startOffset, Math.min(assignment.endOffset, markdown.length));
  const selectedText = assignment.selectedText;

  if (!selectedText.trim()) return null;

  const storedSlice = markdown.slice(startOffset, endOffset);
  if (storedSlice === selectedText) return { start: startOffset, end: endOffset, stale: false };

  if (storedSlice.trim() === selectedText.trim() && storedSlice.trim()) {
    const leading = storedSlice.match(/^\s*/)?.[0].length ?? 0;
    const trailing = storedSlice.match(/\s*$/)?.[0].length ?? 0;
    return { start: startOffset + leading, end: endOffset - trailing, stale: false };
  }

  const firstMatch = markdown.indexOf(selectedText);
  if (firstMatch >= 0) {
    return { start: firstMatch, end: firstMatch + selectedText.length, stale: false };
  }

  return endOffset > startOffset ? { start: startOffset, end: endOffset, stale: true } : null;
}

type DraftSnapshot = {
  title: string;
  slug: string;
  markdown: string;
};

type SaveState = "saved" | "dirty" | "saving" | "error";

type SaveResponse = {
  ok: boolean;
  error?: string;
  slug?: string;
  savedAt?: string;
};

const AUTOSAVE_DEBOUNCE_MS = 1500;
const AUTOSAVE_MIN_INTERVAL_MS = 5000;
const TOAST_MS = 4000;

function makeDraftSnapshot(title: string, slug: string, markdown: string): DraftSnapshot {
  return { title, slug, markdown };
}

function serializeDraft(snapshot: DraftSnapshot) {
  return [snapshot.title, snapshot.slug, snapshot.markdown].join("\u0000");
}

function formatSavedTime(savedAt: string) {
  return new Date(savedAt).toLocaleTimeString("es-ES", {
    hour: "2-digit",
    minute: "2-digit",
  });
}

/* ---------- Layout preference (collapsed panes), persisted per browser ---------- */

const LAYOUT_KEY = "ensayo-obras:admin-layout";
const LAYOUT_EVENT = "ensayo-obras:admin-layout-change";
let memoryLayout = "";

type LayoutPrefs = { left: boolean; preview: boolean };

function subscribeLayout(callback: () => void) {
  window.addEventListener("storage", callback);
  window.addEventListener(LAYOUT_EVENT, callback);
  return () => {
    window.removeEventListener("storage", callback);
    window.removeEventListener(LAYOUT_EVENT, callback);
  };
}

function getLayoutSnapshot() {
  try {
    return window.localStorage.getItem(LAYOUT_KEY) ?? memoryLayout;
  } catch {
    return memoryLayout;
  }
}

function getServerLayoutSnapshot() {
  return "";
}

function parseLayout(raw: string): LayoutPrefs {
  try {
    const parsed = raw ? (JSON.parse(raw) as Partial<LayoutPrefs>) : {};
    return { left: parsed.left !== false, preview: parsed.preview !== false };
  } catch {
    return { left: true, preview: true };
  }
}

function writeLayout(next: LayoutPrefs) {
  memoryLayout = JSON.stringify(next);
  try {
    window.localStorage.setItem(LAYOUT_KEY, memoryLayout);
  } catch {
    // Storage unavailable: keep it in memory for this session.
  }
  window.dispatchEvent(new Event(LAYOUT_EVENT));
}

/* ---------- Snippets ---------- */

type Snippet = {
  key: string;
  label: string;
  icon: IconName;
  title: string;
  build: (markdown: string) => { text: string; select?: [number, number] };
};

function countMatches(markdown: string, pattern: RegExp) {
  return markdown.match(pattern)?.length ?? 0;
}

function selectWord(text: string, word: string): [number, number] | undefined {
  const index = text.indexOf(word);
  return index >= 0 ? [index, index + word.length] : undefined;
}

const SNIPPETS: Snippet[] = [
  {
    key: "scene",
    label: "Escena",
    icon: "curtain",
    title: "Nueva escena (encabezado ###)",
    build: (markdown) => {
      const n = countMatches(markdown, /^#{1,6}\s+Escena\b/gim) + 1;
      const text = `\n### Escena ${n} — Título\n\n`;
      return { text, select: selectWord(text, "Título") };
    },
  },
  {
    key: "line",
    label: "Diálogo",
    icon: "mic",
    title: "Línea de diálogo: **PERSONAJE:** texto",
    build: () => {
      const text = "**PERSONAJE:** ";
      return { text, select: selectWord(text, "PERSONAJE") };
    },
  },
  {
    key: "direction",
    label: "Acotación",
    icon: "eye",
    title: "Acotación escénica: *(…)*",
    build: () => {
      const text = "*(…)*";
      return { text, select: selectWord(text, "…") };
    },
  },
  {
    key: "cue",
    label: "Pista",
    icon: "music",
    title: "Pista de sonido: **[PISTA N · Nombre]**",
    build: (markdown) => {
      const n = countMatches(markdown, /\*\*\[PISTA\b/gi) + 1;
      const text = `**[PISTA ${n} · Nombre]** `;
      return { text, select: selectWord(text, "Nombre") };
    },
  },
  {
    key: "vote",
    label: "Votación",
    icon: "ballot",
    title: "Bloque de votación privada",
    build: () => {
      const text = "\n[vote]\n---\nOpción 1\n---\nOpción 2\n\n";
      return { text, select: selectWord(text, "Opción 1") };
    },
  },
];

const FORMAT_HELP: Array<{ code: string; label: string }> = [
  { code: "# Acto 1", label: "Acto o parte (encabezado)" },
  { code: "### Escena 1 — Título", label: "Escena" },
  { code: "**ROMEO:** Texto de la línea", label: "Diálogo (personaje en mayúsculas)" },
  { code: "*(Entra Julieta.)*", label: "Acotación escénica" },
  { code: "**[PISTA 1 · Nombre]**", label: "Pista de sonido o luz" },
  { code: "[vote]\n---\nOpción 1\n---\nOpción 2", label: "Votación privada (deja una línea en blanco al final)" },
  { code: "![Descripción](/media/foto.jpg)", label: "Imagen" },
  { code: '<audio controls src="/media/pista.mp3"></audio>', label: "Audio" },
];

export function PlayEditor({ play }: PlayEditorProps) {
  const router = useRouter();
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const deleteDialogRef = useRef<HTMLDialogElement | null>(null);
  const helpRef = useRef<HTMLDivElement | null>(null);
  const toastIdRef = useRef(0);
  const initialDraft = makeDraftSnapshot(play.title, play.slug, play.markdown);
  const autosaveTimerRef = useRef<number | null>(null);
  const draftRef = useRef(initialDraft);
  const lastSavedDraftRef = useRef(initialDraft);
  const inFlightDraftRef = useRef<DraftSnapshot | null>(null);
  const queuedDraftRef = useRef<DraftSnapshot | null>(null);
  const queuedSyncRef = useRef(false);
  const lastAutosaveAtRef = useRef(0);
  const [title, setTitle] = useState(play.title);
  const [slug, setSlug] = useState(play.slug);
  const [markdown, setMarkdown] = useState(play.markdown);
  const [actorName, setActorName] = useState("");
  const [editingActorId, setEditingActorId] = useState("");
  const [editingActorName, setEditingActorName] = useState("");
  const [selectedActorIds, setSelectedActorIds] = useState<string[]>([]);
  const [focusedActorId, setFocusedActorId] = useState("");
  const [previewOverride, setPreviewOverride] = useState<string | null>(null);
  const [leftTab, setLeftTab] = useState<LeftTab>("cast");
  const [fragmentFilter, setFragmentFilter] = useState<"all" | "focused">("all");
  const [pendingDeleteActorId, setPendingDeleteActorId] = useState("");
  const [helpOpen, setHelpOpen] = useState(false);
  const [cursorOffset, setCursorOffset] = useState(0);
  const [selection, setSelection] = useState({
    startOffset: 0,
    endOffset: 0,
    selectedText: "",
  });
  const [selectionMenu, setSelectionMenu] = useState<SelectionMenuState | null>(null);
  const [toast, setToast] = useState<ToastState | null>(null);
  const [saveState, setSaveState] = useState<SaveState>("saved");
  const [saveError, setSaveError] = useState("");
  const [lastSavedAt, setLastSavedAt] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const layoutRaw = useSyncExternalStore(subscribeLayout, getLayoutSnapshot, getServerLayoutSnapshot);
  const layout = useMemo(() => parseLayout(layoutRaw), [layoutRaw]);

  const deferredMarkdown = useDeferredValue(markdown);

  const focusedActor = play.actors.find((actor) => actor.id === focusedActorId) ?? null;
  const previewCandidate = previewOverride ?? focusedActor?.id ?? "";
  const previewActorId = play.actors.some((actor) => actor.id === previewCandidate) ? previewCandidate : "";
  const previewActor = play.actors.find((actor) => actor.id === previewActorId) ?? null;
  const pendingDeleteActor = play.actors.find((actor) => actor.id === pendingDeleteActorId) ?? null;

  const notify = useCallback((message: string, kind: ToastState["kind"] = "ok") => {
    toastIdRef.current += 1;
    setToast({ id: toastIdRef.current, message, kind });
  }, []);

  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(null), TOAST_MS);
    return () => window.clearTimeout(timer);
  }, [toast]);

  const clearAutosaveTimer = useCallback(() => {
    if (autosaveTimerRef.current !== null) {
      window.clearTimeout(autosaveTimerRef.current);
      autosaveTimerRef.current = null;
    }
  }, []);

  const persistDraft = useCallback(
    async (
      snapshot: DraftSnapshot,
      options: {
        force?: boolean;
        keepalive?: boolean;
        sync?: boolean;
      } = {},
    ) => {
      const snapshotKey = serializeDraft(snapshot);
      const lastSavedKey = serializeDraft(lastSavedDraftRef.current);

      if (!options.force && snapshotKey === lastSavedKey) {
        return true;
      }

      if (inFlightDraftRef.current) {
        queuedDraftRef.current = snapshot;
        queuedSyncRef.current = queuedSyncRef.current || Boolean(options.sync);
        return true;
      }

      inFlightDraftRef.current = snapshot;
      clearAutosaveTimer();
      setSaveState("saving");
      setSaveError("");

      try {
        const response = await fetch(`/api/admin/obras/${play.id}/save`, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
          },
          body: JSON.stringify({
            title: snapshot.title,
            slug: snapshot.slug,
            markdown: snapshot.markdown,
            sync: options.sync === true,
          }),
          keepalive: options.keepalive === true,
          credentials: "same-origin",
        });

        const result = (await response.json()) as SaveResponse;

        if (!response.ok || !result.ok) {
          throw new Error(result.error || "No se pudo guardar la obra.");
        }

        const savedSnapshot = {
          ...snapshot,
          slug: result.slug || snapshot.slug,
        };

        lastSavedDraftRef.current = savedSnapshot;
        lastAutosaveAtRef.current = Date.now();
        setLastSavedAt(result.savedAt || new Date().toISOString());
        setSaveState("saved");
        setSaveError("");

        if (result.slug && draftRef.current.slug === snapshot.slug && result.slug !== snapshot.slug) {
          setSlug(result.slug);
          draftRef.current = {
            ...draftRef.current,
            slug: result.slug,
          };
        }

        return true;
      } catch (caughtError) {
        setSaveState("error");
        setSaveError(caughtError instanceof Error ? caughtError.message : "No se pudo guardar la obra.");
        return false;
      } finally {
        inFlightDraftRef.current = null;

        if (queuedDraftRef.current) {
          const nextDraft = queuedDraftRef.current;
          const shouldSync = queuedSyncRef.current;

          queuedDraftRef.current = null;
          queuedSyncRef.current = false;
          void persistDraft(nextDraft, { force: true, sync: shouldSync });
        } else if (serializeDraft(draftRef.current) !== serializeDraft(lastSavedDraftRef.current)) {
          setSaveState((current) => (current === "error" ? current : "dirty"));
          const dueAt = Math.max(
            Date.now() + AUTOSAVE_DEBOUNCE_MS,
            lastAutosaveAtRef.current + AUTOSAVE_MIN_INTERVAL_MS,
          );

          autosaveTimerRef.current = window.setTimeout(() => {
            void persistDraft(draftRef.current);
          }, Math.max(0, dueAt - Date.now()));
        }
      }
    },
    [clearAutosaveTimer, play.id],
  );

  const scheduleAutosave = useCallback(() => {
    clearAutosaveTimer();

    if (serializeDraft(draftRef.current) === serializeDraft(lastSavedDraftRef.current)) {
      return;
    }

    const dueAt = Math.max(Date.now() + AUTOSAVE_DEBOUNCE_MS, lastAutosaveAtRef.current + AUTOSAVE_MIN_INTERVAL_MS);

    autosaveTimerRef.current = window.setTimeout(() => {
      void persistDraft(draftRef.current);
    }, Math.max(0, dueAt - Date.now()));
  }, [clearAutosaveTimer, persistDraft]);

  const flushDraft = useCallback(
    async (options: { keepalive?: boolean; sync?: boolean } = {}) => {
      clearAutosaveTimer();

      if (serializeDraft(draftRef.current) === serializeDraft(lastSavedDraftRef.current)) {
        return true;
      }

      return persistDraft(draftRef.current, {
        force: true,
        keepalive: options.keepalive,
        sync: options.sync,
      });
    },
    [clearAutosaveTimer, persistDraft],
  );

  useEffect(() => {
    draftRef.current = makeDraftSnapshot(title, slug, markdown);

    if (serializeDraft(draftRef.current) === serializeDraft(lastSavedDraftRef.current)) {
      clearAutosaveTimer();
      setSaveState((current) => (current === "saving" || current === "error" ? current : "saved"));
      return;
    }

    setSaveState((current) => (current === "saving" || current === "error" ? current : "dirty"));
    scheduleAutosave();
  }, [clearAutosaveTimer, scheduleAutosave, title, slug, markdown]);

  useEffect(() => {
    function handleVisibilityChange() {
      if (document.visibilityState === "hidden") {
        void flushDraft({ keepalive: true });
      }
    }

    function handlePageHide() {
      void flushDraft({ keepalive: true });
    }

    function handleBeforeUnload(event: BeforeUnloadEvent) {
      if (
        serializeDraft(draftRef.current) === serializeDraft(lastSavedDraftRef.current) &&
        !inFlightDraftRef.current
      ) {
        return;
      }

      event.preventDefault();
      event.returnValue = "";
    }

    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("pagehide", handlePageHide);
    window.addEventListener("beforeunload", handleBeforeUnload);

    return () => {
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("pagehide", handlePageHide);
      window.removeEventListener("beforeunload", handleBeforeUnload);
      clearAutosaveTimer();
    };
  }, [clearAutosaveTimer, flushDraft]);

  function refreshSelection() {
    const textarea = textareaRef.current;

    if (!textarea) {
      return;
    }

    const startOffset = textarea.selectionStart;
    const endOffset = textarea.selectionEnd;
    const selectedText = markdown.slice(startOffset, endOffset);
    const nextSelection = {
      startOffset,
      endOffset,
      selectedText,
    };

    setSelection(nextSelection);
    setCursorOffset(textarea.selectionDirection === "backward" ? startOffset : endOffset);

    if (endOffset > startOffset && selectedText.trim()) {
      if (!selectionMenu && focusedActor && !selectedActorIds.length) {
        setSelectedActorIds([focusedActor.id]);
      }

      setSelectionMenu({
        ...nextSelection,
        ...getTextareaSelectionAnchor(textarea, endOffset),
      });
      return;
    }

    setSelectionMenu(null);
  }

  useEffect(() => {
    if (!selectionMenu) {
      return;
    }

    const closeMenu = () => setSelectionMenu(null);

    window.addEventListener("resize", closeMenu);
    window.addEventListener("scroll", closeMenu, true);

    return () => {
      window.removeEventListener("resize", closeMenu);
      window.removeEventListener("scroll", closeMenu, true);
    };
  }, [selectionMenu]);

  const savePlay = useCallback(() => {
    void (async () => {
      const ok = await flushDraft({ sync: true });
      if (ok) notify("Obra guardada.");
    })();
  }, [flushDraft, notify]);

  // Ctrl/⌘ + S → save and sync.
  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent) {
      if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === "s") {
        event.preventDefault();
        savePlay();
      }
    }

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [savePlay]);

  // Close the format help popover on outside click / Esc.
  useEffect(() => {
    if (!helpOpen) return;

    function handlePointerDown(event: PointerEvent) {
      if (helpRef.current && event.target instanceof Node && !helpRef.current.contains(event.target)) {
        setHelpOpen(false);
      }
    }

    function handleKeyDown(event: KeyboardEvent) {
      if (event.key === "Escape") setHelpOpen(false);
    }

    document.addEventListener("pointerdown", handlePointerDown);
    document.addEventListener("keydown", handleKeyDown);
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown);
      document.removeEventListener("keydown", handleKeyDown);
    };
  }, [helpOpen]);

  function createActor() {
    if (!actorName.trim()) {
      notify("Escribe un nombre para el actor.", "error");
      return;
    }

    const formData = new FormData();
    formData.set("playId", play.id);
    formData.set("name", actorName);

    startTransition(async () => {
      if (!(await flushDraft())) {
        return;
      }

      const result = await createActorAction(formData);

      if (!result.ok) {
        notify(result.error || "No se pudo crear el actor.", "error");
        return;
      }

      setActorName("");
      notify("Actor creado.");
      router.refresh();
    });
  }

  function requestDeleteActor(actorId: string) {
    setPendingDeleteActorId(actorId);
    deleteDialogRef.current?.showModal();
  }

  function deleteActor(actorId: string) {
    const formData = new FormData();
    formData.set("playId", play.id);
    formData.set("actorId", actorId);

    startTransition(async () => {
      if (!(await flushDraft())) {
        return;
      }

      const result = await deleteActorAction(formData);

      if (!result.ok) {
        notify(result.error || "No se pudo borrar el actor.", "error");
        return;
      }

      setSelectedActorIds((current) => current.filter((id) => id !== actorId));
      if (focusedActorId === actorId) {
        setFocusedActorId("");
      }
      if (previewOverride === actorId) {
        setPreviewOverride(null);
      }
      deleteDialogRef.current?.close();
      notify("Actor eliminado.");
      router.refresh();
    });
  }

  function beginRenameActor(actorId: string, name: string) {
    setEditingActorId(actorId);
    setEditingActorName(name);
  }

  function cancelRenameActor() {
    setEditingActorId("");
    setEditingActorName("");
  }

  function renameActor(actorId: string) {
    const formData = new FormData();
    formData.set("playId", play.id);
    formData.set("actorId", actorId);
    formData.set("name", editingActorName);

    startTransition(async () => {
      if (!(await flushDraft())) {
        return;
      }

      const result = await updateActorNameAction(formData);

      if (!result.ok) {
        notify(result.error || "No se pudo cambiar el nombre del actor.", "error");
        return;
      }

      setEditingActorId("");
      setEditingActorName("");
      notify("Nombre actualizado. Sus fragmentos se conservaron.");
      router.refresh();
    });
  }

  function saveAssignment(actorIds = selectedActorIds) {
    const formData = new FormData();
    formData.set("playId", play.id);
    formData.set("startOffset", String(selection.startOffset));
    formData.set("endOffset", String(selection.endOffset));
    formData.set("selectedText", selection.selectedText);
    formData.set("actorIds", actorIds.join(","));
    formData.set("markdown", markdown);

    startTransition(async () => {
      if (!(await flushDraft())) {
        return;
      }

      const result = await saveAssignmentAction(formData);

      if (!result.ok) {
        notify(result.error || "No se pudo guardar el fragmento.", "error");
        return;
      }

      notify("Fragmento asignado.");
      setSelectionMenu(null);
      router.refresh();
    });
  }

  function deleteAssignment(assignmentId: string) {
    const formData = new FormData();
    formData.set("playId", play.id);
    formData.set("assignmentId", assignmentId);

    startTransition(async () => {
      if (!(await flushDraft())) {
        return;
      }

      const result = await deleteAssignmentAction(formData);

      if (!result.ok) {
        notify(result.error || "No se pudo borrar el fragmento.", "error");
        return;
      }

      notify("Fragmento eliminado.");
      router.refresh();
    });
  }

  function toggleStatus(field: "published" | "hidden" | "active", value: boolean) {
    const formData = new FormData();
    formData.set("id", play.id);
    formData.set(field, String(value));

    startTransition(async () => {
      if (!(await flushDraft())) {
        return;
      }

      const result =
        field === "published"
          ? await setPlayPublishedAction(formData)
          : field === "hidden"
            ? await setPlayHiddenAction(formData)
            : await setPlayActiveAction(formData);

      if (!result.ok) {
        notify(result.error || "No se pudo actualizar el estado.", "error");
        return;
      }

      notify("Estado actualizado.");
      router.refresh();
    });
  }

  function toggleSelectedActor(actorId: string) {
    setSelectedActorIds((current) =>
      current.includes(actorId)
        ? current.filter((id) => id !== actorId)
        : [...current, actorId],
    );
  }

  function focusActor(actorId: string) {
    const next = focusedActorId === actorId ? "" : actorId;
    setFocusedActorId(next);
    setPreviewOverride(null);
    setFragmentFilter(next ? "focused" : "all");
    setSelectedActorIds(next ? [next] : []);
  }

  function handleInsert(snippet: string, select?: [number, number]) {
    const textarea = textareaRef.current;
    const start = textarea?.selectionStart ?? markdown.length;
    const end = textarea?.selectionEnd ?? markdown.length;

    const nextValue = insertAtSelection(markdown, start, end, snippet);
    setMarkdown(nextValue);
    setSelectionMenu(null);

    requestAnimationFrame(() => {
      textarea?.focus();
      if (select) {
        textarea?.setSelectionRange(start + select[0], start + select[1]);
      } else {
        const nextCursor = start + snippet.length;
        textarea?.setSelectionRange(nextCursor, nextCursor);
      }
      setCursorOffset(start + (select ? select[1] : snippet.length));
    });
  }

  function insertSnippet(snippet: Snippet) {
    const { text, select } = snippet.build(markdown);
    handleInsert(text, select);
  }

  const goToAssignment = useCallback((assignment: AssignmentSummary) => {
    const textarea = textareaRef.current;
    const range = resolveAssignmentRange(markdown, assignment);

    if (!textarea || !range) {
      notify("Ese fragmento ya no está en el guion.", "error");
      return;
    }

    const top = getTextareaOffsetTop(textarea, range.start);
    textarea.scrollTop = Math.max(0, top - textarea.clientHeight / 3);
    textarea.scrollIntoView({ block: "nearest" });

    requestAnimationFrame(() => {
      textarea.focus({ preventScroll: true });
      textarea.setSelectionRange(range.start, range.end);
      setCursorOffset(range.end);
      setSelection({
        startOffset: range.start,
        endOffset: range.end,
        selectedText: markdown.slice(range.start, range.end),
      });
    });
  }, [markdown, notify]);

  const handleGoToClick = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      const assignment = play.assignments.find((item) => item.id === event.currentTarget.dataset.assignmentId);
      if (assignment) goToAssignment(assignment);
    },
    [goToAssignment, play.assignments],
  );

  const handleDeleteAssignmentClick = (event: React.MouseEvent<HTMLButtonElement>) => {
    const id = event.currentTarget.dataset.assignmentId;
    if (id) deleteAssignment(id);
  };

  function refreshVotes() {
    startTransition(async () => {
      if (!(await flushDraft())) {
        return;
      }

      router.refresh();
      notify("Votos actualizados.");
    });
  }

  function setPane(pane: keyof LayoutPrefs, value: boolean) {
    writeLayout({ ...layout, [pane]: value });
  }

  /* ---------- Derived data ---------- */

  const lineCountByActor = useMemo(() => {
    const counts = new Map<string, number>();
    for (const actor of play.actors) {
      counts.set(actor.id, getMyLines(deferredMarkdown, play.assignments, actor.id).length);
    }
    return counts;
  }, [deferredMarkdown, play.actors, play.assignments]);

  const fragmentCountByActor = useMemo(() => {
    const counts = new Map<string, number>();
    for (const assignment of play.assignments) {
      for (const id of assignment.actorIds) counts.set(id, (counts.get(id) ?? 0) + 1);
    }
    return counts;
  }, [play.assignments]);

  const orderedAssignments = useMemo(
    () =>
      play.assignments
        .map((assignment) => ({ assignment, range: resolveAssignmentRange(deferredMarkdown, assignment) }))
        .sort((a, b) => (a.range?.start ?? Number.MAX_SAFE_INTEGER) - (b.range?.start ?? Number.MAX_SAFE_INTEGER)),
    [deferredMarkdown, play.assignments],
  );

  const visibleAssignments =
    fragmentFilter === "focused" && focusedActor
      ? orderedAssignments.filter(({ assignment }) => assignment.actorIds.includes(focusedActor.id))
      : orderedAssignments;

  const sections = useMemo(() => parseSections(deferredMarkdown, []), [deferredMarkdown]);

  const currentSection = useMemo(() => {
    let found: (typeof sections)[number] | null = null;
    for (const section of sections) {
      if (section.startOffset <= cursorOffset) found = section;
      else break;
    }
    return found;
  }, [sections, cursorOffset]);

  const stats = useMemo(() => {
    const words = deferredMarkdown.trim() ? deferredMarkdown.trim().split(/\s+/).length : 0;
    return { words, characters: deferredMarkdown.length };
  }, [deferredMarkdown]);

  const cursorLine = useMemo(() => {
    let line = 1;
    const limit = Math.min(cursorOffset, markdown.length);
    for (let index = 0; index < limit; index += 1) {
      if (markdown.charCodeAt(index) === 10) line += 1;
    }
    return line;
  }, [cursorOffset, markdown]);

  const isVisible = !play.hidden;
  const canActivate = play.published && isVisible;
  const activeDisabled = isPending || (!play.isActive && !canActivate);

  const saveLabel =
    saveState === "saving"
      ? "Guardando…"
      : saveState === "dirty"
        ? "Cambios sin guardar"
        : saveState === "error"
          ? "Error al guardar"
          : lastSavedAt
            ? `Guardado ${formatSavedTime(lastSavedAt)}`
            : "Guardado";

  const gridMode = `${layout.left ? "L" : ""}${layout.preview ? "P" : ""}` || "none";
  const publicPath = `/obras/${play.slug}`;

  /* ---------- Render ---------- */

  function renderActorRow(actor: ActorSummary) {
    const { person, role } = splitActorName(actor.name);
    const isFocused = focusedActor?.id === actor.id;
    const isEditing = editingActorId === actor.id;
    const lines = lineCountByActor.get(actor.id) ?? 0;
    const fragments = fragmentCountByActor.get(actor.id) ?? 0;

    if (isEditing) {
      return (
        <li key={actor.id} className="a-ed-actor is-editing">
          <form
            className="a-ed-rename"
            onSubmit={(event) => {
              event.preventDefault();
              renameActor(actor.id);
            }}
          >
            <input
              className="a-input"
              autoFocus
              value={editingActorName}
              aria-label="Nombre del actor"
              onChange={(event) => setEditingActorName(event.target.value)}
              onKeyDown={(event) => {
                if (event.key === "Escape") {
                  event.preventDefault();
                  cancelRenameActor();
                }
              }}
            />
            <div className="a-ed-renameActions">
              <span className="a-small a-muted">Enter guarda · Esc cancela</span>
              <button className="a-btn a-btn--ghost a-btn--sm" type="button" onClick={cancelRenameActor} disabled={isPending}>
                Cancelar
              </button>
              <button className="a-btn a-btn--primary a-btn--sm" type="submit" disabled={isPending}>
                Guardar
              </button>
            </div>
          </form>
        </li>
      );
    }

    return (
      <li key={actor.id} className={`a-ed-actor ${isFocused ? "is-focus" : ""}`}>
        <button
          type="button"
          className="a-ed-actorMain"
          onClick={() => focusActor(actor.id)}
          aria-pressed={isFocused}
          title={isFocused ? "Quitar foco" : "Enfocar: resalta sus líneas y filtra sus fragmentos"}
        >
          <span className="a-ed-avatar" aria-hidden="true">
            {initials(role || person)}
          </span>
          <span className="a-ed-actorText">
            <span className="a-ed-actorRole">{role || person}</span>
            {role ? <span className="a-ed-actorPerson">{person}</span> : null}
          </span>
          <span className="a-ed-actorStats">
            <span title="Líneas habladas">{lines} lín.</span>
            <span title="Fragmentos asignados">{fragments} frag.</span>
          </span>
        </button>
        <span className="a-ed-actorActions">
          <button
            type="button"
            className="a-btn a-btn--ghost a-btn--sm a-btn--icon"
            onClick={() => beginRenameActor(actor.id, actor.name)}
            disabled={isPending}
            title="Renombrar"
            aria-label={`Renombrar a ${actor.name}`}
          >
            <Icon name="sparkDoc" size={15} />
          </button>
          <button
            type="button"
            className="a-btn a-btn--ghost a-btn--danger a-btn--sm a-btn--icon"
            onClick={() => requestDeleteActor(actor.id)}
            disabled={isPending}
            title="Eliminar"
            aria-label={`Eliminar a ${actor.name}`}
          >
            <Icon name="trash" size={15} />
          </button>
        </span>
      </li>
    );
  }

  function renderCastTab() {
    return (
      <div className="a-ed-tabBody">
        <form
          className="a-ed-addActor"
          onSubmit={(event) => {
            event.preventDefault();
            createActor();
          }}
        >
          <div className="a-ed-addRow">
            <input
              className="a-input"
              placeholder="Laura (Julieta)"
              value={actorName}
              aria-label="Nuevo actor"
              onChange={(event) => setActorName(event.target.value)}
            />
            <button className="a-btn a-btn--primary" type="submit" disabled={isPending || !actorName.trim()}>
              Agregar
            </button>
          </div>
          <p className="a-small a-muted">Usa «Persona (Personaje)», ej. Laura (Julieta)</p>
        </form>

        {play.actors.length ? (
          <ul className="a-ed-actorList">{play.actors.map(renderActorRow)}</ul>
        ) : (
          <div className="a-empty a-ed-empty">
            <Icon name="user" size={28} />
            <p>Aún no hay actores. Agrega el reparto para asignar fragmentos.</p>
          </div>
        )}

        {play.actors.length ? (
          <p className="a-small a-muted a-ed-tip">
            Toca un actor para enfocarlo: se resaltan sus líneas en la vista previa y se preselecciona al asignar.
          </p>
        ) : null}
      </div>
    );
  }

  function renderFragmentsTab() {
    return (
      <div className="a-ed-tabBody">
        <div className="a-ed-chips" role="group" aria-label="Filtrar fragmentos">
          <button
            type="button"
            className={`a-ed-chip ${fragmentFilter === "all" || !focusedActor ? "is-on" : ""}`}
            onClick={() => setFragmentFilter("all")}
          >
            Todos <span className="a-ed-chipCount">{play.assignments.length}</span>
          </button>
          {focusedActor ? (
            <button
              type="button"
              className={`a-ed-chip ${fragmentFilter === "focused" ? "is-on" : ""}`}
              onClick={() => setFragmentFilter("focused")}
            >
              {actorLabel(focusedActor)}{" "}
              <span className="a-ed-chipCount">{fragmentCountByActor.get(focusedActor.id) ?? 0}</span>
            </button>
          ) : (
            <span className="a-small a-muted">Enfoca un actor en «Reparto» para filtrar.</span>
          )}
        </div>

        {visibleAssignments.length ? (
          <ol className="a-ed-fragList">
            {visibleAssignments.map(({ assignment, range }) => (
              <li key={assignment.id} className={`a-ed-frag ${range?.stale ? "is-stale" : ""}`}>
                <p className="a-ed-fragText">“{assignment.selectedText.trim()}”</p>
                <div className="a-ed-fragMeta">
                  <span className="a-ed-fragActors">
                    {assignment.actorNames.map((name, index) => {
                      const id = assignment.actorIds[index];
                      const { person, role } = splitActorName(name);
                      return (
                        <span key={id ?? name} className={`a-ed-miniChip ${id === focusedActor?.id ? "is-focus" : ""}`} title={name}>
                          {role || person}
                        </span>
                      );
                    })}
                  </span>
                  <span className="a-ed-fragActions">
                    <button
                      type="button"
                      className="a-btn a-btn--sm"
                      data-assignment-id={assignment.id}
                      onClick={handleGoToClick}
                      disabled={!range}
                      title="Seleccionar en el editor"
                    >
                      Ir
                    </button>
                    <button
                      type="button"
                      className="a-btn a-btn--ghost a-btn--danger a-btn--sm"
                      data-assignment-id={assignment.id}
                      onClick={handleDeleteAssignmentClick}
                      disabled={isPending}
                    >
                      Quitar
                    </button>
                  </span>
                </div>
                {range?.stale ? <p className="a-small a-ed-staleNote">El texto cambió desde que se asignó.</p> : null}
              </li>
            ))}
          </ol>
        ) : (
          <div className="a-empty a-ed-empty">
            <Icon name="list" size={28} />
            <p>
              {play.assignments.length
                ? "Este actor no tiene fragmentos asignados."
                : "Selecciona texto en el editor para asignarlo a uno o varios actores."}
            </p>
          </div>
        )}
      </div>
    );
  }

  function renderVotesTab() {
    const insertVote = SNIPPETS.find((snippet) => snippet.key === "vote");

    return (
      <div className="a-ed-tabBody">
        <div className="a-ed-votesHead">
          <p className="a-small a-muted">Cada actor tiene un voto por bloque; si vuelve a votar, se reemplaza.</p>
          <button className="a-btn a-btn--sm" type="button" onClick={refreshVotes} disabled={isPending}>
            <Icon name="refresh" size={14} />
            Actualizar
          </button>
        </div>

        {play.votes.length ? (
          <div className="a-ed-voteList">
            {play.votes.map((vote) => {
              const max = Math.max(1, ...vote.options.map((option) => option.voteCount));
              return (
                <article key={vote.id} className="a-ed-vote">
                  <header className="a-ed-voteHead">
                    <h3 className="a-ed-voteTitle">{vote.title}</h3>
                    <span className={`a-pill ${vote.totalVotes ? "a-pill--accent" : ""}`}>
                      {vote.totalVotes} de {play.actors.length} actores votaron
                    </span>
                  </header>
                  <ul className="a-ed-voteOptions">
                    {vote.options.map((option) => (
                      <li key={option.id} className="a-ed-voteOption">
                        <div className="a-ed-voteRow">
                          <div className="a-ed-voteLabel">
                            <ReactMarkdown rehypePlugins={[rehypeRaw]} remarkPlugins={[remarkGfm]} components={markdownContentComponents}>
                              {option.label}
                            </ReactMarkdown>
                          </div>
                          <span className="a-ed-voteCount">{option.voteCount}</span>
                        </div>
                        <div className="a-ed-bar" aria-hidden="true">
                          <span style={{ width: `${(option.voteCount / max) * 100}%` }} />
                        </div>
                        <p className="a-small a-muted">
                          {option.actorNames.length ? option.actorNames.join(", ") : "Sin votos todavía."}
                        </p>
                      </li>
                    ))}
                  </ul>
                </article>
              );
            })}
          </div>
        ) : (
          <div className="a-empty a-ed-empty">
            <Icon name="ballot" size={28} />
            <p>Aún no hay votaciones. Escribe un bloque así en el guion:</p>
            <pre className="a-ed-code">{"[vote]\n---\nOpción 1\n---\nOpción 2"}</pre>
            {insertVote ? (
              <button className="a-btn a-btn--sm" type="button" onClick={() => insertSnippet(insertVote)}>
                <Icon name="ballot" size={14} />
                Insertar votación
              </button>
            ) : null}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="a-ed">
      <header className="a-topbar a-ed-top">
        <div className="a-ed-ident">
          <div className="a-ed-crumbRow">
            <Link className="a-ed-crumb" href={ADMIN_PANEL_PATH}>
              Obras
            </Link>
            <span className="a-ed-crumbSep" aria-hidden="true">
              /
            </span>
            <label className="a-ed-slug" title="Dirección pública de la obra">
              <span className="a-ed-slugPrefix">/obras/</span>
              <input
                className="a-ed-slugInput"
                value={slug}
                spellCheck={false}
                aria-label="Slug público"
                size={Math.max(6, Math.min(slug.length + 1, 40))}
                onBlur={() => void flushDraft()}
                onChange={(event) => setSlug(event.target.value)}
              />
            </label>
          </div>
          <input
            className="a-ed-title"
            value={title}
            aria-label="Título de la obra"
            placeholder="Título de la obra"
            onBlur={() => void flushDraft()}
            onChange={(event) => setTitle(event.target.value)}
          />
        </div>

        <div className={`a-ed-save is-${saveState}`} aria-live="polite" title={saveError || undefined}>
          <span className="a-ed-saveDot" aria-hidden="true" />
          <span>{saveLabel}</span>
          {saveState === "error" ? (
            <button type="button" className="a-ed-retry" onClick={savePlay}>
              Reintentar
            </button>
          ) : null}
        </div>

        <div className="a-ed-switches">
          <label className="a-switchLabel" title="Los actores pueden abrirla con el enlace">
            <input
              type="checkbox"
              className="a-switch"
              checked={play.published}
              disabled={isPending}
              onChange={(event) => toggleStatus("published", event.target.checked)}
            />
            Publicada
          </label>
          <label className="a-switchLabel" title="Aparece en la lista pública de obras">
            <input
              type="checkbox"
              className="a-switch"
              checked={isVisible}
              disabled={isPending}
              onChange={(event) => toggleStatus("hidden", !event.target.checked)}
            />
            Visible
          </label>
          <label
            className="a-switchLabel"
            title={
              canActivate || play.isActive
                ? "Obra de portada: se abre directamente al entrar al sitio"
                : "Para activarla, primero debe estar publicada y visible"
            }
          >
            <input
              type="checkbox"
              className="a-switch"
              checked={play.isActive}
              disabled={activeDisabled}
              onChange={(event) => toggleStatus("active", event.target.checked)}
            />
            Activa
          </label>
        </div>

        <div className="a-ed-actions">
          <a className="a-btn a-btn--sm" href={publicPath} target="_blank" rel="noreferrer" title="Ver como actor">
            <Icon name="phone" size={15} />
            <span className="a-ed-btnLabel">Ver como actor</span>
          </a>
          <a className="a-btn a-btn--sm" href={`${publicPath}/pdf`} target="_blank" rel="noreferrer" title="Descargar PDF">
            <Icon name="printer" size={15} />
            <span className="a-ed-btnLabel">PDF</span>
          </a>
          <button
            className="a-btn a-btn--primary a-btn--sm"
            type="button"
            onClick={savePlay}
            disabled={saveState === "saving"}
            title="Guardar y sincronizar (Ctrl/⌘ S)"
          >
            Guardar
            <kbd className="a-kbd a-ed-kbd">Ctrl/⌘ S</kbd>
          </button>
        </div>
      </header>

      <div className="a-ed-grid" data-mode={gridMode}>
        {layout.left ? (
          <aside className="a-ed-pane a-ed-left" aria-label="Reparto, fragmentos y votos">
            <div className="a-ed-paneHead">
              <div className="a-tabs a-ed-tabs" role="tablist">
                <button
                  type="button"
                  role="tab"
                  aria-selected={leftTab === "cast"}
                  className={`a-tab ${leftTab === "cast" ? "is-on" : ""}`}
                  onClick={() => setLeftTab("cast")}
                >
                  Reparto <span className="a-ed-tabCount">{play.actors.length}</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={leftTab === "fragments"}
                  className={`a-tab ${leftTab === "fragments" ? "is-on" : ""}`}
                  onClick={() => setLeftTab("fragments")}
                >
                  Fragmentos <span className="a-ed-tabCount">{play.assignments.length}</span>
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={leftTab === "votes"}
                  className={`a-tab ${leftTab === "votes" ? "is-on" : ""}`}
                  onClick={() => setLeftTab("votes")}
                >
                  Votos <span className="a-ed-tabCount">{play.votes.length}</span>
                </button>
              </div>
              <button
                type="button"
                className="a-btn a-btn--ghost a-btn--sm a-btn--icon a-ed-collapse"
                onClick={() => setPane("left", false)}
                title="Ocultar panel"
                aria-label="Ocultar panel lateral"
              >
                <Icon name="back" size={16} />
              </button>
            </div>
            <div className="a-ed-scroll">
              {leftTab === "cast" ? renderCastTab() : leftTab === "fragments" ? renderFragmentsTab() : renderVotesTab()}
            </div>
          </aside>
        ) : null}

        <section className="a-ed-pane a-ed-center" aria-label="Guion">
          <div className="a-card a-ed-editorCard">
            <div className="a-ed-toolbar" role="toolbar" aria-label="Insertar">
              {layout.left ? null : (
                <button
                  type="button"
                  className="a-ed-tool a-ed-tool--icon"
                  onClick={() => setPane("left", true)}
                  title="Mostrar reparto, fragmentos y votos"
                  aria-label="Mostrar panel lateral"
                >
                  <Icon name="list" size={16} />
                </button>
              )}
              {SNIPPETS.map((snippet) => (
                <button
                  key={snippet.key}
                  type="button"
                  className="a-ed-tool"
                  title={snippet.title}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => insertSnippet(snippet)}
                >
                  <Icon name={snippet.icon} size={16} />
                  <span className="a-ed-toolLabel">{snippet.label}</span>
                </button>
              ))}
              <FileUploadControl
                playId={play.id}
                onInsert={(snippet) => handleInsert(snippet)}
                onStatus={(message, kind) => notify(message, kind)}
              />

              <span className="a-ed-toolSpacer" />

              <div className="a-ed-helpWrap" ref={helpRef}>
                <button
                  type="button"
                  className={`a-ed-tool ${helpOpen ? "is-on" : ""}`}
                  aria-expanded={helpOpen}
                  onClick={() => setHelpOpen((open) => !open)}
                >
                  <Icon name="help" size={16} />
                  <span className="a-ed-toolLabel">Ayuda de formato</span>
                </button>
                {helpOpen ? (
                  <div className="a-ed-help" role="dialog" aria-label="Ayuda de formato">
                    <p className="a-eyebrow">Formato del guion</p>
                    <dl className="a-ed-helpList">
                      {FORMAT_HELP.map((item) => (
                        <div key={item.code} className="a-ed-helpItem">
                          <dt>
                            <code>{item.code}</code>
                          </dt>
                          <dd>{item.label}</dd>
                        </div>
                      ))}
                    </dl>
                    <p className="a-small a-muted">
                      Selecciona texto para asignarlo a actores. <kbd className="a-kbd">Ctrl/⌘ S</kbd> guarda y sincroniza.
                    </p>
                  </div>
                ) : null}
              </div>

              {layout.preview ? null : (
                <button
                  type="button"
                  className="a-ed-tool a-ed-tool--icon"
                  onClick={() => setPane("preview", true)}
                  title="Mostrar vista del actor"
                  aria-label="Mostrar vista del actor"
                >
                  <Icon name="phone" size={16} />
                </button>
              )}
            </div>

            <textarea
              ref={textareaRef}
              className="a-ed-textarea"
              value={markdown}
              spellCheck
              onBlur={() => {
                refreshSelection();
                void flushDraft();
              }}
              onChange={(event) => {
                setMarkdown(event.target.value);
                setSelectionMenu(null);
              }}
              onKeyUp={refreshSelection}
              onMouseUp={refreshSelection}
              onSelect={refreshSelection}
              placeholder={"# Acto 1\n\n### Escena 1 — Título\n\n**ROMEO:** Escribe el guion aquí…"}
              aria-label="Guion en Markdown"
            />

            <footer className="a-ed-status">
              <span>{stats.words.toLocaleString("es-ES")} palabras</span>
              <span>{stats.characters.toLocaleString("es-ES")} caracteres</span>
              <span>Línea {cursorLine}</span>
              <span className="a-ed-statusSection" title={currentSection?.title}>
                {currentSection
                  ? `${currentSection.parentTitle ? `${currentSection.parentTitle} › ` : ""}${currentSection.title}`
                  : "Sin sección"}
              </span>
            </footer>
          </div>

          {selectionMenu ? (
            <SelectionContextMenu
              left={selectionMenu.left}
              top={selectionMenu.top}
              placement={selectionMenu.placement}
              arrowOffset={selectionMenu.arrowOffset}
              selectedText={selectionMenu.selectedText}
              actors={play.actors}
              selectedActorIds={selectedActorIds}
              focusedActor={focusedActor}
              disabled={isPending}
              onToggleActor={toggleSelectedActor}
              onSave={(actorIds) => saveAssignment(actorIds)}
              onClose={() => setSelectionMenu(null)}
            />
          ) : null}
        </section>

        {layout.preview ? (
          <section className="a-ed-pane a-ed-preview" aria-label="Vista del actor">
            <div className="a-ed-paneHead a-ed-previewHead">
              <div className="a-ed-previewTitle">
                <Icon name="phone" size={16} />
                <span>Vista del actor</span>
              </div>
              <select
                className="a-select a-ed-previewSelect"
                value={previewActorId}
                aria-label="Resaltar a…"
                onChange={(event) => setPreviewOverride(event.target.value)}
              >
                <option value="">Resaltar a…</option>
                {play.actors.map((actor) => (
                  <option key={actor.id} value={actor.id}>
                    {actor.name}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="a-btn a-btn--ghost a-btn--sm a-btn--icon"
                onClick={() => setPane("preview", false)}
                title="Ocultar vista previa"
                aria-label="Ocultar vista del actor"
              >
                <Icon name="forward" size={16} />
              </button>
            </div>
            <div className="a-ed-previewBody">
              <div className="a-ed-phone">
                <div className="e-rd a-ed-phoneScreen">
                  <div className="e-rd-header a-ed-phoneHeader">
                    <div className="e-rd-headerRow a-ed-phoneHeaderRow">
                      <span className="e-rd-sceneBtn a-ed-phoneScene">
                        <span className="e-rd-sceneCount">
                          {previewActor ? `Resaltando a ${actorLabel(previewActor)}` : "Sin resaltar"}
                        </span>
                        <span className="e-rd-sceneTitle">
                          <span className="e-rd-sceneTitleText">{title || "Sin título"}</span>
                        </span>
                      </span>
                    </div>
                  </div>
                  <div className="e-rd-article a-ed-phoneArticle">
                    <MarkdownArticle
                      key={previewActorId || "preview-play"}
                      markdown={deferredMarkdown}
                      assignments={play.assignments}
                      activeActorId={previewActorId}
                      playId={play.id}
                      actors={play.actors}
                      enableVoting={false}
                    />
                  </div>
                </div>
              </div>
            </div>
          </section>
        ) : null}
      </div>

      <dialog
        ref={deleteDialogRef}
        className="a-dialog"
        onClose={() => setPendingDeleteActorId("")}
        aria-label="Eliminar actor"
      >
        <div className="a-dialogBody">
          <h2 className="a-h2">¿Eliminar a {pendingDeleteActor?.name ?? "este actor"}?</h2>
          <p className="a-muted">
            {(() => {
              const count = pendingDeleteActor ? fragmentCountByActor.get(pendingDeleteActor.id) ?? 0 : 0;
              return count
                ? `Se quitarán sus ${count} fragmento${count === 1 ? "" : "s"} asignado${count === 1 ? "" : "s"}.`
                : "No tiene fragmentos asignados.";
            })()}{" "}
            Esta acción no se puede deshacer.
          </p>
        </div>
        <div className="a-dialogFoot">
          <button className="a-btn a-btn--ghost" type="button" onClick={() => deleteDialogRef.current?.close()}>
            Cancelar
          </button>
          <button
            className="a-btn a-btn--primary"
            type="button"
            disabled={isPending || !pendingDeleteActor}
            onClick={() => pendingDeleteActor && deleteActor(pendingDeleteActor.id)}
          >
            Eliminar
          </button>
        </div>
      </dialog>

      {toast ? (
        <div key={toast.id} className={`a-toast ${toast.kind === "error" ? "a-toast--error" : ""}`} role="status">
          <Icon name={toast.kind === "error" ? "close" : "check"} size={16} />
          <span>{toast.message}</span>
        </div>
      ) : null}
    </div>
  );
}
