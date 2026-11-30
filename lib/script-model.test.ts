import { describe, expect, test } from "bun:test";
import {
  actorLabel,
  diffMyLines,
  getAudioTracks,
  getMyLines,
  initials,
  markdownToPlainText,
  parseSections,
  splitActorName,
} from "./script-model";
import type { AssignmentSummary, PublicPlayDetail } from "./types";

const MD = [
  "# Romeo y Julieta — Versión breve",
  "",
  "Una obra de prueba.",
  "",
  "## Guion",
  "",
  "Prólogo antes de las escenas.",
  "",
  "### Escena 1 — El balcón",
  "",
  "*(Noche. Jardín de los Capuleto.)*",
  "",
  "**ROMEO:** ¿Qué luz se abre en aquella ventana?",
  "",
  "**JULIETA:** ¡Ay de mí! *(suspira)* Romeo, Romeo.",
  "",
  "**[PISTA 1 · Viento nocturno]** Suena mientras Julieta se asoma.",
  "",
  '<audio src="/media/plays/demo/01-viento.mp3"></audio>',
  "",
  "**ROMEO:** ¿Sigo escuchando o le hablo?",
  "",
  "```",
  "## No es un encabezado",
  "```",
  "",
  "[vote]",
  "¿Final?",
  "---",
  "Feliz",
  "---",
  "Trágico",
  "",
  "### Escena 2 — La celda",
  "",
  "- **FRAY LORENZO:** Despacio y con prudencia.",
  "- **ROMEO:** Corre quien tropieza.",
  "",
  "| Personaje | Objeto |",
  "|---|---|",
  "| JULIETA | Daga |",
  "",
  "<audio controls><source src='/media/plays/demo/02_campanas-lejanas.ogg'></audio>",
  "",
  "<audio src=\"/media/plays/demo/01-viento.mp3\"></audio>",
  "",
  "## Créditos",
  "",
  "Fin.",
].join("\n");

const ROMEO = { id: "a-romeo", name: "Pedro (Romeo)" };
const JULIETA = { id: "a-julieta", name: "Laura (Julieta)" };
const FRAY = { id: "a-fray", name: "Tomás" };

function assign(md: string, id: string, text: string, actor: { id: string; name: string }, occurrence = 1): AssignmentSummary {
  let at = -1;
  for (let i = 0; i < occurrence; i += 1) at = md.indexOf(text, at + 1);
  if (at < 0) throw new Error(`missing ${text}`);
  return { id, startOffset: at, endOffset: at + text.length, selectedText: text, actorIds: [actor.id], actorNames: [actor.name] };
}

function assignmentsFor(md: string): AssignmentSummary[] {
  return [
    assign(md, "r1", "¿Qué luz se abre en aquella ventana?", ROMEO),
    assign(md, "j1", "¡Ay de mí!", JULIETA),
    assign(md, "j2", "Romeo, Romeo.", JULIETA),
    assign(md, "r2", "¿Sigo escuchando o le hablo?", ROMEO),
    assign(md, "f1", "Despacio y con prudencia.", FRAY),
    assign(md, "r3", "Corre quien tropieza.", ROMEO),
  ];
}

function play(md: string, overrides: Partial<PublicPlayDetail> = {}): PublicPlayDetail {
  return {
    id: "p1",
    title: "Romeo y Julieta",
    slug: "romeo",
    markdown: md,
    actors: [ROMEO, JULIETA, FRAY],
    assignments: overrides.assignments ?? assignmentsFor(md),
    version: "v",
    updatedAt: "2026-01-01",
    ...overrides,
  };
}

describe("names", () => {
  test("splitActorName", () => {
    expect(splitActorName("Laura (Julieta)")).toEqual({ person: "Laura", role: "Julieta" });
    expect(splitActorName("Tomás")).toEqual({ person: "Tomás", role: "" });
    expect(splitActorName("  Ana  María ( Nodriza ) ")).toEqual({ person: "Ana María", role: "Nodriza" });
  });
  test("actorLabel", () => {
    expect(actorLabel(ROMEO)).toBe("Romeo");
    expect(actorLabel(FRAY)).toBe("Tomás");
  });
  test("initials", () => {
    expect(initials("María")).toBe("MA");
    expect(initials("Juan Pablo")).toBe("JP");
    expect(initials("Ñoño")).toBe("ÑO");
    expect(initials("")).toBe("");
  });
});

describe("markdownToPlainText", () => {
  test("strips syntax", () => {
    expect(markdownToPlainText("**ROMEO:** Hola *(ríe)* [link](http://x) ![img](a.png) <b>x</b>  \n fin \\*")).toBe(
      "ROMEO: Hola (ríe) link x fin *",
    );
    expect(markdownToPlainText("## Escena 1 — El balcón")).toBe("Escena 1 — El balcón");
    expect(markdownToPlainText("snake_case _énfasis_ &amp;")).toBe("snake_case énfasis &");
  });
});

describe("parseSections", () => {
  const md = MD;
  const sections = parseSections(md, assignmentsFor(md), ROMEO.id);
  test("headings outside code and votes", () => {
    expect(sections.map((s) => s.title)).toEqual([
      "Romeo y Julieta — Versión breve",
      "Guion",
      "Escena 1 — El balcón",
      "Escena 2 — La celda",
      "Créditos",
    ]);
    expect(sections.map((s) => s.index)).toEqual([0, 1, 2, 3, 4]);
    expect(sections.map((s) => s.level)).toEqual([1, 2, 3, 3, 2]);
  });
  test("offsets and parents", () => {
    const guion = sections[1];
    expect(md.slice(guion.startOffset).startsWith("## Guion")).toBe(true);
    expect(guion.endOffset).toBe(md.indexOf("## Créditos"));
    expect(sections[2].endOffset).toBe(md.indexOf("### Escena 2"));
    expect(sections[0].endOffset).toBe(md.length);
    expect(sections[2].parentTitle).toBe("Guion");
    expect(sections[1].parentTitle).toBe("Romeo y Julieta — Versión breve");
    expect(sections[0].parentTitle).toBeNull();
  });
  test("line counts and roles use next heading of any level", () => {
    expect(sections.map((s) => s.myLineCount)).toEqual([0, 0, 2, 1, 0]);
    expect(sections[2].roles).toEqual(["Romeo", "Julieta"]);
    expect(sections[3].roles).toEqual(["Tomás", "Romeo"]);
    expect(sections[1].roles).toEqual([]);
  });
  test("no actor -> zero counts", () => {
    expect(parseSections(md, assignmentsFor(md)).every((s) => s.myLineCount === 0)).toBe(true);
  });
});

describe("getMyLines", () => {
  const md = MD;
  test("romeo", () => {
    const lines = getMyLines(md, assignmentsFor(md), ROMEO.id);
    expect(lines.map((l) => l.text)).toEqual([
      "¿Qué luz se abre en aquella ventana?",
      "¿Sigo escuchando o le hablo?",
      "Corre quien tropieza.",
    ]);
    expect(lines.every((l) => l.speaker === "ROMEO")).toBe(true);
    expect(lines[0].cue).toEqual({ speaker: null, text: "Prólogo antes de las escenas." });
    expect(lines[1].cue).toEqual({ speaker: "JULIETA", text: "¡Ay de mí! (suspira) Romeo, Romeo." });
    expect(lines[2].cue).toEqual({ speaker: "FRAY LORENZO", text: "Despacio y con prudencia." });
    expect(lines[0].sectionIndex).toBe(2);
    expect(lines[0].sectionTitle).toBe("Escena 1 — El balcón");
    expect(lines[2].sectionIndex).toBe(3);
    expect(md.slice(lines[2].startOffset, lines[2].endOffset)).toBe("- **ROMEO:** Corre quien tropieza.");
    expect(new Set(lines.map((l) => l.key)).size).toBe(3);
    expect(lines[0].key).toMatch(/^[0-9a-z]+$/);
  });
  test("merges assignments in the same block", () => {
    const lines = getMyLines(md, assignmentsFor(md), JULIETA.id);
    expect(lines).toHaveLength(1);
    expect(lines[0].assignmentIds).toEqual(["j1", "j2"]);
    expect(lines[0].text).toBe("¡Ay de mí! (suspira) Romeo, Romeo.");
    expect(lines[0].cue?.speaker).toBe("ROMEO");
  });
  test("stale offsets fall back to unique text", () => {
    const shifted = assignmentsFor(md).map((a) => ({ ...a, startOffset: a.startOffset + 7, endOffset: a.endOffset + 7 }));
    expect(getMyLines(md, shifted, ROMEO.id).map((l) => l.text)).toHaveLength(3);
  });
  test("duplicate lines get distinct keys", () => {
    const dup = "**ROMEO:** Sí.\n\n**JULIETA:** ¿Sí?\n\n**ROMEO:** Sí.";
    const lines = getMyLines(dup, [assign(dup, "a", "Sí.", ROMEO, 1), assign(dup, "b", "Sí.", ROMEO, 2)], ROMEO.id);
    expect(lines).toHaveLength(2);
    expect(lines[1].key).toBe(`${lines[0].key}-2`);
    expect(lines[1].cue).toEqual({ speaker: "JULIETA", text: "¿Sí?" });
  });
});

describe("getAudioTracks", () => {
  test("cues, fallback labels, dedupe", () => {
    const tracks = getAudioTracks(MD);
    expect(tracks).toEqual([
      {
        src: "/media/plays/demo/01-viento.mp3",
        label: "PISTA 1 · Viento nocturno",
        detail: "Suena mientras Julieta se asoma.",
        sectionTitle: "Escena 1 — El balcón",
      },
      {
        src: "/media/plays/demo/02_campanas-lejanas.ogg",
        label: "campanas lejanas",
        detail: null,
        sectionTitle: "Escena 2 — La celda",
      },
    ]);
  });
});

describe("diffMyLines", () => {
  test("no change", () => {
    expect(diffMyLines(play(MD), play(MD), ROMEO.id)).toEqual({ changes: [], otherChanges: false });
  });
  test("changed line only", () => {
    const md2 = MD.replace("¿Sigo escuchando o le hablo?", "¿Escucho más o respondo?");
    const prev = play(MD);
    const next = play(md2, {
      assignments: assignmentsFor(MD)
        .filter((a) => a.id !== "r2")
        .map((a) => assign(md2, a.id, a.selectedText, a.actorIds[0] === ROMEO.id ? ROMEO : a.actorIds[0] === JULIETA.id ? JULIETA : FRAY))
        .concat([assign(md2, "r2", "¿Escucho más o respondo?", ROMEO)]),
    });
    const diff = diffMyLines(prev, next, ROMEO.id);
    expect(diff.changes).toEqual([
      {
        kind: "changed",
        sectionTitle: "Escena 1 — El balcón",
        before: "¿Sigo escuchando o le hablo?",
        after: "¿Escucho más o respondo?",
      },
    ]);
    expect(diff.otherChanges).toBe(false);
  });
  test("added line and other changes", () => {
    const md2 = MD.replace("Fin.", "**ROMEO:** Adiós.\n\nFin del todo.");
    const next = play(md2, { assignments: [...assignmentsFor(md2), assign(md2, "r4", "Adiós.", ROMEO)] });
    const diff = diffMyLines(play(MD), next, ROMEO.id);
    expect(diff.changes).toEqual([{ kind: "added", sectionTitle: "Créditos", after: "Adiós." }]);
    expect(diff.otherChanges).toBe(true);
  });
  test("removed line; cast change counts as other", () => {
    const prev = play(MD);
    const next = play(MD, {
      assignments: assignmentsFor(MD).filter((a) => a.id !== "r3"),
      actors: [ROMEO, JULIETA, { id: "a-fray", name: "Tomás (Fray Lorenzo)" }],
    });
    const diff = diffMyLines(prev, next, ROMEO.id);
    expect(diff.changes).toEqual([{ kind: "removed", sectionTitle: "Escena 2 — La celda", before: "Corre quien tropieza." }]);
    expect(diff.otherChanges).toBe(true);
  });
});
