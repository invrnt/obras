/**
 * Pure helpers that turn a play's markdown + assignments into the structures the phone UI needs.
 * No React, no DOM: safe on server and client. CONTRACT — signatures are fixed; see the docs on each.
 */
import { parsePlayContent } from "@/lib/markdown-votes";
import { normalizeMediaSrc } from "@/lib/media";
import type { ActorSummary, AssignmentSummary, PublicPlayDetail } from "@/lib/types";

export type ActorIdentity = {
  /** Real person: "Laura" from "Laura (Julieta)". Whole name when there is no "(…)". */
  person: string;
  /** Character: "Julieta" from "Laura (Julieta)". "" when there is none. */
  role: string;
};

export type ScriptSection = {
  /** Position among ALL rendered headings (h1–h4) of the article, in DOM order. */
  index: number;
  level: number;
  title: string;
  startOffset: number;
  /** Offset where the next heading of the same or higher level starts (or markdown.length). */
  endOffset: number;
  /** Title of the closest higher-level heading (e.g. the "## Guion" over "### Escena 1"), or null. */
  parentTitle: string | null;
  /**
   * Lines of the given actor inside [startOffset, nextHeadingOffset) — see getMyLines. 0 when no actor.
   * NOTE: nextHeadingOffset is the next heading of ANY level, so a parent like "## Guion" only counts the
   * lines that sit before its first child heading (its children count their own). `endOffset` is unaffected.
   */
  myLineCount: number;
  /**
   * Display names (role || person) of every actor with an assignment in the section, in first-appearance order.
   * Uses the same [startOffset, nextHeadingOffset) range as myLineCount (an assignment counts where it starts).
   */
  roles: string[];
};

export type MyLine = {
  /** Stable key for progress tracking: hash of speaker + text (a "-2", "-3"… suffix on repeated identical lines). */
  key: string;
  assignmentIds: string[];
  /** Offsets of the markdown block (paragraph / list item / table row) containing the assignment(s). */
  startOffset: number;
  endOffset: number;
  /** "MARÍA" from a leading **MARÍA:** label, else null. */
  speaker: string | null;
  /** Plain text of the block without the speaker label and markdown syntax. Stage directions kept as "(…)". */
  text: string;
  /** Closest previous script block that is NOT this actor's (another character's line, or narration), plain text. */
  cue: { speaker: string | null; text: string } | null;
  /** Index (ScriptSection.index) and title of the deepest heading that contains the line. */
  sectionIndex: number | null;
  sectionTitle: string | null;
};

export type AudioTrack = {
  /** Normalized media src (normalizeMediaSrc). */
  src: string;
  /** Text of the closest previous bold cue like **[PISTA 2 · Brillo]** (brackets stripped), else the file name without its numeric prefix/extension. */
  label: string;
  /** Plain text that follows that cue on the same paragraph ("Suena mientras…"), or null. */
  detail: string | null;
  sectionTitle: string | null;
};

export type LineChange = {
  kind: "changed" | "added" | "removed";
  sectionTitle: string | null;
  before?: string;
  after?: string;
};

export type MyLinesDiff = {
  changes: LineChange[];
  /** True when anything else in the script/cast changed besides this actor's lines. */
  otherChanges: boolean;
};

/* ------------------------------------------------------------------ */
/* Internal: blocks                                                     */
/* ------------------------------------------------------------------ */

type BlockKind =
  | "heading"
  | "line"
  | "cue"
  | "direction"
  | "pending"
  | "narration"
  | "html"
  | "code"
  | "vote"
  | "rule";

type Block = {
  kind: BlockKind;
  start: number;
  end: number;
  /** Raw markdown of the block without list markers / table pipes (cells joined with " · "). */
  content: string;
  /** Headings only. */
  level?: number;
  title?: string;
};

type Heading = { index: number; level: number; title: string; start: number };

type LineInfo = { text: string; start: number; end: number };

/** Blocks that count as something the actor SAYS (stage directions / cues assigned to them are not lines). */
const SPOKEN_KINDS: ReadonlySet<BlockKind> = new Set<BlockKind>(["line", "narration"]);

function toLines(markdown: string): LineInfo[] {
  const parts = markdown.split("\n");
  const lines: LineInfo[] = [];
  let start = 0;
  for (const text of parts) {
    lines.push({ text, start, end: start + text.length });
    start += text.length + 1;
  }
  return lines;
}

const HEADING_RE = /^ {0,3}(#{1,6})(?:[ \t]+(.*?))?[ \t]*$/;
const FENCE_RE = /^ {0,3}(`{3,}|~{3,})/;
const LIST_RE = /^(\s*)([-*+]|\d{1,9}[.)])(\s+|$)/;
const RULE_RE = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const SETEXT_RE = /^ {0,3}(=+|-+)[ \t]*$/;
const TABLE_SEP_RE = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
const CUE_RE = /^\*\*\[([^\]\n]+)\]\*\*/;
const SPEAKER_RE = /^\*\*([^*\n]{1,60}?)(:?)\*\*(:?)[ \t]*/;

function headingTitle(raw: string): string {
  return markdownToPlainText(raw.replace(/[ \t]+#+[ \t]*$/, "").replace(/^#+$/, ""));
}

function parseSpeaker(content: string): { speaker: string; rest: string } | null {
  const match = content.trim().match(SPEAKER_RE);
  if (!match || (!match[2] && !match[3])) {
    return null;
  }
  const speaker = markdownToPlainText(match[1]).replace(/:+$/, "").trim();
  if (!speaker || speaker.length > 40) {
    return null;
  }
  return { speaker, rest: content.trim().slice(match[0].length) };
}

function classify(content: string): BlockKind {
  const text = content.trim();
  if (CUE_RE.test(text)) return "cue";
  if (parseSpeaker(text)) return "line";
  if (/^<[a-zA-Z!/]/.test(text)) return "html";
  const em = text.match(/^(\*|_)([^*_][\s\S]*)\1$/);
  if (em && !em[2].includes(em[1])) {
    return /^\s*🔊/u.test(em[2]) ? "pending" : "direction";
  }
  return "narration";
}

function tableCells(text: string): string {
  return text
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((cell) => cell.trim())
    .filter(Boolean)
    .join(" · ");
}

function parseBlocks(markdown: string): Block[] {
  const lines = toLines(markdown);
  const votes = parsePlayContent(markdown).votes;
  const blocks: Block[] = [];
  let current: { start: number; end: number; parts: string[]; list: boolean } | null = null;

  const flush = () => {
    if (current) {
      const content = current.parts.join("\n");
      blocks.push({ kind: classify(content), start: current.start, end: current.end, content });
      current = null;
    }
  };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    const vote = votes.find((v) => line.start >= v.startOffset && line.start < v.endOffset);
    if (vote) {
      flush();
      const last = blocks[blocks.length - 1];
      if (!(last && last.kind === "vote" && last.start === vote.startOffset)) {
        blocks.push({
          kind: "vote",
          start: vote.startOffset,
          end: Math.min(vote.endOffset, markdown.length),
          content: "",
        });
      }
      continue;
    }

    const trimmed = line.text.trim();
    if (!trimmed) {
      flush();
      continue;
    }

    const fence = line.text.match(FENCE_RE);
    if (fence) {
      flush();
      const marker = fence[1];
      let close = i + 1;
      while (close < lines.length) {
        const candidate = lines[close].text.match(/^ {0,3}(`{3,}|~{3,})[ \t]*$/);
        if (candidate && candidate[1][0] === marker[0] && candidate[1].length >= marker.length) break;
        close += 1;
      }
      const last = lines[Math.min(close, lines.length - 1)];
      blocks.push({ kind: "code", start: line.start, end: last.end, content: "" });
      i = close;
      continue;
    }

    const heading = line.text.match(HEADING_RE);
    if (heading) {
      flush();
      blocks.push({
        kind: "heading",
        start: line.start,
        end: line.end,
        content: line.text,
        level: heading[1].length,
        title: headingTitle(heading[2] ?? ""),
      });
      continue;
    }

    const cur = current as { start: number; end: number; parts: string[]; list: boolean } | null;
    if (cur && !cur.list && SETEXT_RE.test(line.text)) {
      const content = cur.parts.join("\n");
      blocks.push({
        kind: "heading",
        start: cur.start,
        end: line.end,
        content,
        level: trimmed.startsWith("=") ? 1 : 2,
        title: headingTitle(content),
      });
      current = null;
      continue;
    }

    if (RULE_RE.test(line.text)) {
      flush();
      blocks.push({ kind: "rule", start: line.start, end: line.end, content: "" });
      continue;
    }

    if (/^\s*\|/.test(line.text)) {
      flush();
      if (!TABLE_SEP_RE.test(line.text)) {
        const content = tableCells(line.text);
        blocks.push({ kind: classify(content), start: line.start, end: line.end, content });
      }
      continue;
    }

    const item = line.text.match(LIST_RE);
    if (item) {
      flush();
      current = { start: line.start, end: line.end, parts: [line.text.slice(item[0].length)], list: true };
      continue;
    }

    if (cur) {
      cur.parts.push(line.text);
      cur.end = line.end;
    } else {
      current = { start: line.start, end: line.end, parts: [line.text], list: false };
    }
  }
  flush();
  return blocks;
}

function headingsOf(blocks: Block[]): Heading[] {
  const headings: Heading[] = [];
  for (const block of blocks) {
    if (block.kind === "heading" && (block.level ?? 7) <= 4) {
      headings.push({ index: headings.length, level: block.level ?? 1, title: block.title ?? "", start: block.start });
    }
  }
  return headings;
}

function headingAt(headings: Heading[], offset: number): Heading | null {
  let found: Heading | null = null;
  for (const heading of headings) {
    if (heading.start <= offset) found = heading;
    else break;
  }
  return found;
}

/** Plain text of a script block; for **NAME:** lines the label is split off. */
function blockText(block: Block): { speaker: string | null; text: string } {
  if (block.kind === "line") {
    const parsed = parseSpeaker(block.content);
    if (parsed) return { speaker: parsed.speaker, text: markdownToPlainText(parsed.rest) };
  }
  return { speaker: null, text: markdownToPlainText(block.content) };
}

/** Same rules as resolveHighlightRange in components/shared/markdown-article.tsx. */
function resolveRange(markdown: string, assignment: AssignmentSummary): { start: number; end: number } | null {
  const start = Math.max(0, Math.min(assignment.startOffset, markdown.length));
  const end = Math.max(start, Math.min(assignment.endOffset, markdown.length));
  const selected = assignment.selectedText;
  if (!selected.trim()) return null;

  const stored = markdown.slice(start, end);
  if (stored === selected) return { start, end };
  if (stored.trim() === selected) {
    const lead = stored.match(/^\s*/)?.[0].length ?? 0;
    const trail = stored.match(/\s*$/)?.[0].length ?? 0;
    return { start: start + lead, end: end - trail };
  }
  const first = markdown.indexOf(selected);
  if (first >= 0 && first === markdown.lastIndexOf(selected)) {
    return { start: first, end: first + selected.length };
  }
  if (end > start) return { start, end };
  return null;
}

function hashString(value: string): string {
  let hash = 5381;
  for (let i = 0; i < value.length; i += 1) {
    hash = ((hash << 5) + hash + value.charCodeAt(i)) >>> 0;
  }
  return hash.toString(36);
}

function computeMyLines(markdown: string, blocks: Block[], assignments: AssignmentSummary[], actorId: string): MyLine[] {
  const headings = headingsOf(blocks);
  const owned = new Map<number, string[]>();

  const mine = assignments
    .filter((assignment) => assignment.actorIds.includes(actorId))
    .map((assignment) => ({ assignment, range: resolveRange(markdown, assignment) }))
    .filter((entry): entry is { assignment: AssignmentSummary; range: { start: number; end: number } } => entry.range !== null)
    .sort((a, b) => a.range.start - b.range.start);

  for (const { assignment, range } of mine) {
    blocks.forEach((block, index) => {
      if (!SPOKEN_KINDS.has(block.kind)) return;
      const overlaps = block.start < range.end && range.start < block.end;
      const emptyAt = range.start === range.end && range.start >= block.start && range.start <= block.end;
      if (overlaps || emptyAt) {
        const ids = owned.get(index) ?? [];
        if (!ids.includes(assignment.id)) ids.push(assignment.id);
        owned.set(index, ids);
      }
    });
  }

  const seen = new Map<string, number>();
  const result: MyLine[] = [];
  const indices = [...owned.keys()].sort((a, b) => a - b);

  for (const index of indices) {
    const block = blocks[index];
    const { speaker, text } = blockText(block);

    let cue: MyLine["cue"] = null;
    for (let j = index - 1; j >= 0; j -= 1) {
      const candidate = blocks[j];
      if ((candidate.kind === "line" || candidate.kind === "narration") && !owned.has(j)) {
        const plain = blockText(candidate);
        if (plain.text || plain.speaker) {
          cue = plain;
          break;
        }
      }
    }

    const base = hashString(`${speaker ?? ""}\u0000${text}`);
    const count = (seen.get(base) ?? 0) + 1;
    seen.set(base, count);
    const heading = headingAt(headings, block.start);

    result.push({
      key: count > 1 ? `${base}-${count}` : base,
      assignmentIds: owned.get(index) ?? [],
      startOffset: block.start,
      endOffset: block.end,
      speaker,
      text,
      cue,
      sectionIndex: heading ? heading.index : null,
      sectionTitle: heading ? heading.title : null,
    });
  }
  return result;
}

/* ------------------------------------------------------------------ */
/* Public API                                                           */
/* ------------------------------------------------------------------ */

export function splitActorName(name: string): ActorIdentity {
  const clean = name.replace(/\s+/g, " ").trim();
  const match = clean.match(/^(.*?)\s*\(([^()]*)\)$/);
  if (!match) return { person: clean, role: "" };
  const person = match[1].trim();
  const role = match[2].trim();
  if (!person) return { person: role, role: "" };
  return { person, role };
}

/** Main label for an actor: the character if known, else the person. */
export function actorLabel(actor: ActorSummary): string {
  const { person, role } = splitActorName(actor.name);
  return role || person;
}

/** Up to 2 uppercase letters for an avatar ("María" -> "MA", "Juan Pablo" -> "JP"). */
export function initials(name: string): string {
  const words = name
    .replace(/\([^)]*\)/g, " ")
    .split(/[\s\-_.]+/)
    .map((word) => Array.from(word).filter((ch) => ch.toLowerCase() !== ch.toUpperCase() || /\d/.test(ch)).join(""))
    .filter(Boolean);
  if (!words.length) {
    const fallback = Array.from(name).filter((ch) => /\S/.test(ch));
    return fallback.slice(0, 2).join("").toLocaleUpperCase("es");
  }
  if (words.length === 1) return Array.from(words[0]).slice(0, 2).join("").toLocaleUpperCase("es");
  return (Array.from(words[0])[0] + Array.from(words[1])[0]).toLocaleUpperCase("es");
}

/** Markdown snippet -> plain text (no **, *, links, images, html tags; collapses whitespace). */
export function markdownToPlainText(markdown: string): string {
  const escaped: string[] = [];
  let text = markdown.replace(/\\([\\`*_{}[\]()#+\-.!|>~<])/g, (_, ch: string) => {
    escaped.push(ch);
    return `${escaped.length - 1}`;
  });

  text = text
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<br\s*\/?>/gi, " ")
    .replace(/<\/?[a-zA-Z][^>]*>/g, " ")
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\[[^\]]*\]/g, "$1")
    .replace(/`+([^`]*)`+/g, "$1")
    .replace(/^ {0,3}#{1,6}[ \t]+/gm, "")
    .replace(/[ \t]+#+[ \t]*$/gm, "")
    .replace(/^\s*>\s?/gm, "")
    .replace(/^\s*([-*+]|\d{1,9}[.)])[ \t]+/gm, "")
    .replace(/~~([\s\S]+?)~~/g, "$1");

  let previous = "";
  while (previous !== text) {
    previous = text;
    text = text.replace(/(\*\*|__)([\s\S]+?)\1/g, "$2");
  }
  text = text
    .replace(/\*/g, "")
    .replace(/(^|[^A-Za-z0-9À-ɏ])_+/g, "$1")
    .replace(/_+(?=[^A-Za-z0-9À-ɏ]|$)/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&apos;/g, "'")
    .replace(/&amp;/g, "&")
    .replace(/(\d+)/g, (_, index: string) => escaped[Number(index)] ?? "");

  return text.replace(/\s+/g, " ").trim();
}

/**
 * Every h1–h4 heading outside fenced code and outside vote blocks (parsePlayContent(markdown).votes ranges),
 * in document order, so `index` matches `article.querySelectorAll("h1,h2,h3,h4")` minus `.voteBlock` ones.
 * myLineCount and roles use [startOffset, next heading of any level) — see ScriptSection.
 */
export function parseSections(markdown: string, assignments: AssignmentSummary[], actorId?: string): ScriptSection[] {
  const blocks = parseBlocks(markdown);
  const headings = headingsOf(blocks);
  const myLines = actorId ? computeMyLines(markdown, blocks, assignments, actorId) : [];

  const resolved = assignments
    .map((assignment) => ({ assignment, range: resolveRange(markdown, assignment) }))
    .filter((entry): entry is { assignment: AssignmentSummary; range: { start: number; end: number } } => entry.range !== null)
    .sort((a, b) => a.range.start - b.range.start);

  const stack: Heading[] = [];
  return headings.map((heading, position) => {
    while (stack.length && stack[stack.length - 1].level >= heading.level) stack.pop();
    const parent = stack[stack.length - 1] ?? null;
    stack.push(heading);

    const nextAny = headings[position + 1]?.start ?? markdown.length;
    const nextSameOrHigher = headings.slice(position + 1).find((other) => other.level <= heading.level);
    const endOffset = nextSameOrHigher ? nextSameOrHigher.start : markdown.length;

    const roles: string[] = [];
    for (const { assignment, range } of resolved) {
      if (range.start < heading.start || range.start >= nextAny) continue;
      assignment.actorIds.forEach((id, i) => {
        const name = assignment.actorNames[i] ?? id;
        const { person, role } = splitActorName(name);
        const label = role || person;
        if (label && !roles.includes(label)) roles.push(label);
      });
    }

    return {
      index: heading.index,
      level: heading.level,
      title: heading.title,
      startOffset: heading.start,
      endOffset,
      parentTitle: parent ? parent.title : null,
      myLineCount: myLines.filter((line) => line.startOffset >= heading.start && line.startOffset < nextAny).length,
      roles,
    };
  });
}

/** The actor's spoken lines (script lines and narration, not directions/cues) in script order; assignments inside the same block are merged into one MyLine. */
export function getMyLines(markdown: string, assignments: AssignmentSummary[], actorId: string): MyLine[] {
  return computeMyLines(markdown, parseBlocks(markdown), assignments, actorId);
}

function labelFromFile(src: string): string {
  const path = src.split(/[?#]/)[0] ?? "";
  let file = path.split("/").filter(Boolean).pop() ?? src;
  try {
    file = decodeURIComponent(file);
  } catch {
    // keep raw
  }
  const label = file
    .replace(/\.[a-z0-9]{1,5}$/i, "")
    .replace(/^\d+[\s._-]*/, "")
    .replace(/[_-]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  return label || file;
}

/** Every <audio src> / <source src> in the markdown, in order, de-duplicated by src. */
export function getAudioTracks(markdown: string): AudioTrack[] {
  const blocks = parseBlocks(markdown);
  const tracks: AudioTrack[] = [];
  const seen = new Set<string>();
  let cue: { label: string; detail: string | null } | null = null;
  let sectionTitle: string | null = null;
  const tagRe = /<(audio|source)\b[^>]*?\ssrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))[^>]*>/gi;

  for (const block of blocks) {
    if (block.kind === "heading") {
      if ((block.level ?? 7) <= 4) sectionTitle = block.title ?? null;
      cue = null;
      continue;
    }
    if (block.kind === "code" || block.kind === "vote") continue;

    const cueMatch = block.content.trim().match(CUE_RE);
    if (cueMatch) {
      const rest = block.content.trim().slice(cueMatch[0].length);
      const detail = markdownToPlainText(rest);
      cue = { label: markdownToPlainText(cueMatch[1]), detail: detail || null };
    }

    const raw = markdown.slice(block.start, block.end);
    tagRe.lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = tagRe.exec(raw))) {
      const value = (match[2] ?? match[3] ?? match[4] ?? "").trim();
      if (!value) continue;
      const src = normalizeMediaSrc(value);
      if (seen.has(src)) continue;
      seen.add(src);
      tracks.push({
        src,
        label: cue?.label || labelFromFile(src),
        detail: cue ? cue.detail : null,
        sectionTitle,
      });
      cue = null;
    }
  }
  return tracks;
}

type DiffOp = { op: "equal" | "removed" | "added"; line: MyLine };

function diffSequences(before: MyLine[], after: MyLine[]): DiffOp[] {
  const id = (line: MyLine) => `${line.sectionTitle ?? ""}\u0000${line.speaker ?? ""}\u0000${line.text}`;
  const a = before.map(id);
  const b = after.map(id);
  const table: number[][] = Array.from({ length: a.length + 1 }, () => new Array<number>(b.length + 1).fill(0));
  for (let i = a.length - 1; i >= 0; i -= 1) {
    for (let j = b.length - 1; j >= 0; j -= 1) {
      table[i][j] = a[i] === b[j] ? table[i + 1][j + 1] + 1 : Math.max(table[i + 1][j], table[i][j + 1]);
    }
  }
  const ops: DiffOp[] = [];
  let i = 0;
  let j = 0;
  while (i < a.length || j < b.length) {
    if (i < a.length && j < b.length && a[i] === b[j]) {
      ops.push({ op: "equal", line: after[j] });
      i += 1;
      j += 1;
    } else if (j < b.length && (i >= a.length || table[i][j + 1] >= table[i + 1][j])) {
      ops.push({ op: "added", line: after[j] });
      j += 1;
    } else {
      ops.push({ op: "removed", line: before[i] });
      i += 1;
    }
  }
  return ops;
}

function stripRanges(markdown: string, lines: MyLine[]): string {
  let out = "";
  let cursor = 0;
  for (const line of [...lines].sort((x, y) => x.startOffset - y.startOffset)) {
    if (line.startOffset < cursor) continue;
    out += markdown.slice(cursor, line.startOffset);
    cursor = line.endOffset;
  }
  out += markdown.slice(cursor);
  return out
    .split("\n")
    .map((row) => row.trimEnd())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function castSignature(play: PublicPlayDetail, actorId: string): string {
  const actors = play.actors.map((actor) => `${actor.id}=${actor.name}`).join("|");
  const others = play.assignments
    .filter((assignment) => !assignment.actorIds.includes(actorId))
    .map((assignment) => `${assignment.selectedText}\u0000${[...assignment.actorIds].sort().join(",")}`)
    .sort()
    .join("|");
  return `${actors}\u0001${others}`;
}

/** What changed for this actor between two versions of the play (pairs removed+added in the same section as "changed"). */
export function diffMyLines(previous: PublicPlayDetail, next: PublicPlayDetail, actorId: string): MyLinesDiff {
  const before = getMyLines(previous.markdown, previous.assignments, actorId);
  const after = getMyLines(next.markdown, next.assignments, actorId);
  const ops = diffSequences(before, after);
  const changes: LineChange[] = [];

  let k = 0;
  while (k < ops.length) {
    if (ops[k].op === "equal") {
      k += 1;
      continue;
    }
    const run: DiffOp[] = [];
    while (k < ops.length && ops[k].op !== "equal") {
      run.push(ops[k]);
      k += 1;
    }
    const added = run.filter((op) => op.op === "added");
    const used = new Set<DiffOp>();
    const runChanges: Array<{ order: number; change: LineChange }> = [];
    run.forEach((op, order) => {
      if (op.op !== "removed") return;
      const partner = added.find((candidate) => !used.has(candidate) && candidate.line.sectionTitle === op.line.sectionTitle);
      if (partner) {
        used.add(partner);
        runChanges.push({
          order,
          change: { kind: "changed", sectionTitle: op.line.sectionTitle, before: op.line.text, after: partner.line.text },
        });
      } else {
        runChanges.push({ order, change: { kind: "removed", sectionTitle: op.line.sectionTitle, before: op.line.text } });
      }
    });
    run.forEach((op, order) => {
      if (op.op === "added" && !used.has(op)) {
        runChanges.push({ order, change: { kind: "added", sectionTitle: op.line.sectionTitle, after: op.line.text } });
      }
    });
    runChanges.sort((x, y) => x.order - y.order).forEach((entry) => changes.push(entry.change));
  }

  const otherChanges =
    previous.title !== next.title ||
    castSignature(previous, actorId) !== castSignature(next, actorId) ||
    stripRanges(previous.markdown, before) !== stripRanges(next.markdown, after);

  return { changes, otherChanges };
}

/**
 * Heading level that represents "scenes": the most frequent level among sections with ≥2 headings
 * (ties → the deeper level). Falls back to the shallowest level present; null when there are no headings.
 */
export function pickSceneLevel(sections: ScriptSection[]): number | null {
  if (!sections.length) return null;
  const counts = new Map<number, number>();
  for (const section of sections) counts.set(section.level, (counts.get(section.level) ?? 0) + 1);
  let best: number | null = null;
  let bestCount = 1;
  for (const [level, count] of counts) {
    if (count > bestCount || (count === bestCount && best !== null && level > best)) {
      best = level;
      bestCount = count;
    }
  }
  return best ?? Math.min(...counts.keys());
}
