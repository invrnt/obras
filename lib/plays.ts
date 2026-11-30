import { createHash } from "node:crypto";

import { dbExecute as d1Execute, dbFirst as d1First, dbQuery as d1Query } from "@/lib/db";
import { buildVoteReviews, parsePlayContent } from "@/lib/markdown-votes";
import type {
  AdminPlayDetail,
  AdminPlaySummary,
  AssignmentSummary,
  PublicPlayDetail,
  PublicPlaySummary,
  VoteBallotSummary,
} from "@/lib/types";
import { makeExcerpt, slugify } from "@/lib/utils";

type PlayRow = {
  id: string;
  title: string;
  slug: string;
  markdown: string;
  published: number;
  hidden: number;
  is_active: number;
  updated_at: string;
  actor_count?: number;
  assignment_count?: number;
  vote_count?: number;
};

type ActorRow = {
  id: string;
  name: string;
};

type AssignmentJoinRow = {
  assignment_id: string;
  start_offset: number;
  end_offset: number;
  selected_text: string;
  actor_id: string | null;
  actor_name: string | null;
};

type PlayStatusRow = {
  id: string;
  slug: string;
  published: number;
  hidden: number;
};

type VoteRow = {
  vote_block_id: string;
  actor_id: string;
  actor_name: string;
  option_id: string;
  option_label: string;
  updated_at: string;
};

function toBool(value: number | string | null | undefined) {
  return Number(value || 0) === 1;
}

function toCount(value: number | string | null | undefined) {
  return Number(value || 0);
}

function mapAssignments(rows: AssignmentJoinRow[]): AssignmentSummary[] {
  const grouped = new Map<string, AssignmentSummary>();

  for (const row of rows) {
    const current = grouped.get(row.assignment_id);

    if (current) {
      if (row.actor_id && row.actor_name) {
        current.actorIds.push(row.actor_id);
        current.actorNames.push(row.actor_name);
      }
      continue;
    }

    grouped.set(row.assignment_id, {
      id: row.assignment_id,
      startOffset: Number(row.start_offset),
      endOffset: Number(row.end_offset),
      selectedText: row.selected_text,
      actorIds: row.actor_id ? [row.actor_id] : [],
      actorNames: row.actor_name ? [row.actor_name] : [],
    });
  }

  return [...grouped.values()];
}

async function getActorsByPlayId(playId: string) {
  const rows = await d1Query<ActorRow>(
    `SELECT id, name
     FROM actors
     WHERE play_id = ?
     ORDER BY name ASC`,
    [playId],
  );

  return rows.map((actor) => ({
    id: actor.id,
    name: actor.name,
  }));
}

async function getAssignmentsByPlayId(playId: string) {
  const rows = await d1Query<AssignmentJoinRow>(
    `SELECT
       fa.id AS assignment_id,
       fa.start_offset,
       fa.end_offset,
       fa.selected_text,
       a.id AS actor_id,
       a.name AS actor_name
     FROM fragment_assignments fa
     LEFT JOIN fragment_assignment_actors faa ON faa.assignment_id = fa.id
     LEFT JOIN actors a ON a.id = faa.actor_id
     WHERE fa.play_id = ?
     ORDER BY fa.start_offset ASC, a.name ASC`,
    [playId],
  );

  return mapAssignments(rows);
}

async function getVotesByPlayId(playId: string): Promise<VoteBallotSummary[]> {
  const rows = await d1Query<VoteRow>(
    `SELECT
       vote_block_id,
       actor_id,
       actor_name,
       option_id,
       option_label,
       updated_at
     FROM play_votes
     WHERE play_id = ?
     ORDER BY updated_at DESC, actor_name ASC`,
    [playId],
  );

  return rows.map((row) => ({
    voteId: row.vote_block_id,
    actorId: row.actor_id,
    actorName: row.actor_name,
    optionId: row.option_id,
    optionLabel: row.option_label,
    updatedAt: row.updated_at,
  }));
}

async function buildPlayDetail(play: PlayRow): Promise<AdminPlayDetail> {
  const { votes } = parsePlayContent(play.markdown);
  const [actors, assignments, voteBallots] = await Promise.all([
    getActorsByPlayId(play.id),
    getAssignmentsByPlayId(play.id),
    getVotesByPlayId(play.id),
  ]);

  return {
    id: play.id,
    title: play.title,
    slug: play.slug,
    markdown: play.markdown,
    published: toBool(play.published),
    hidden: toBool(play.hidden),
    isActive: toBool(play.is_active),
    actors,
    assignments,
    votes: buildVoteReviews(votes, voteBallots),
  };
}

/** Stable content hash for offline sync: ignores publish/active toggles that only bump updated_at. */
function computePlayVersion(play: Pick<AdminPlayDetail, "title" | "markdown" | "actors" | "assignments">) {
  const payload = JSON.stringify([
    play.title,
    play.markdown,
    play.actors.map((actor) => [actor.id, actor.name]),
    play.assignments.map((assignment) => [
      assignment.id,
      assignment.startOffset,
      assignment.endOffset,
      assignment.selectedText,
      [...assignment.actorIds].sort(),
    ]),
  ]);

  return createHash("sha1").update(payload).digest("hex").slice(0, 16);
}

function mapPublicPlay(play: AdminPlayDetail, updatedAt: string): PublicPlayDetail {
  return {
    id: play.id,
    title: play.title,
    slug: play.slug,
    markdown: play.markdown,
    actors: play.actors,
    assignments: play.assignments,
    version: computePlayVersion(play),
    updatedAt,
  };
}

async function touchPlay(playId: string) {
  await d1Execute(`UPDATE plays SET updated_at = CURRENT_TIMESTAMP WHERE id = ?`, [playId]);
}

async function cleanupOrphanAssignments(playId: string) {
  await d1Execute(
    `DELETE FROM fragment_assignments
     WHERE play_id = ?
       AND id NOT IN (
         SELECT DISTINCT assignment_id
         FROM fragment_assignment_actors
       )`,
    [playId],
  );
}

export async function isSlugTaken(slug: string, excludeId?: string) {
  const row = excludeId
    ? await d1First<{ id: string }>(`SELECT id FROM plays WHERE slug = ? AND id <> ? LIMIT 1`, [slug, excludeId])
    : await d1First<{ id: string }>(`SELECT id FROM plays WHERE slug = ? LIMIT 1`, [slug]);

  return Boolean(row);
}

export async function getPlaySlugById(id: string) {
  const row = await d1First<{ slug: string }>(`SELECT slug FROM plays WHERE id = ? LIMIT 1`, [id]);
  return row?.slug ?? null;
}

export async function getPlayStatusById(id: string) {
  const row = await d1First<PlayStatusRow>(
    `SELECT id, slug, published, hidden FROM plays WHERE id = ? LIMIT 1`,
    [id],
  );

  if (!row) {
    return null;
  }

  return {
    id: row.id,
    slug: row.slug,
    published: toBool(row.published),
    hidden: toBool(row.hidden),
  };
}

export async function getAdminPlayList(): Promise<AdminPlaySummary[]> {
  const rows = await d1Query<PlayRow>(
    `SELECT
       p.id,
       p.title,
       p.slug,
       p.markdown,
       p.published,
       p.hidden,
       p.is_active,
       p.updated_at,
       (SELECT COUNT(*) FROM actors a WHERE a.play_id = p.id) AS actor_count,
       (SELECT COUNT(*) FROM fragment_assignments fa WHERE fa.play_id = p.id) AS assignment_count,
       (SELECT COUNT(*) FROM play_votes pv WHERE pv.play_id = p.id) AS vote_count
      FROM plays p
      ORDER BY p.updated_at DESC`,
  );

  return rows.map((play) => {
    const voteBlockCount = parsePlayContent(play.markdown).votes.length;

    return {
      id: play.id,
      title: play.title,
      slug: play.slug,
      published: toBool(play.published),
      hidden: toBool(play.hidden),
      isActive: toBool(play.is_active),
      updatedAt: play.updated_at,
      actorCount: toCount(play.actor_count),
      assignmentCount: toCount(play.assignment_count),
      voteBlockCount,
      voteCount: toCount(play.vote_count),
    };
  });
}

export async function getAdminPlayById(id: string) {
  const play = await d1First<PlayRow>(
    `SELECT id, title, slug, markdown, published, hidden, is_active, updated_at
     FROM plays
     WHERE id = ?
     LIMIT 1`,
    [id],
  );

  return play ? buildPlayDetail(play) : null;
}

export async function getActivePublicPlay() {
  const play = await d1First<PlayRow>(
    `SELECT id, title, slug, markdown, published, hidden, is_active, updated_at
     FROM plays
     WHERE is_active = 1 AND published = 1 AND hidden = 0
     ORDER BY updated_at DESC
     LIMIT 1`,
  );

  if (!play) {
    return null;
  }

  return mapPublicPlay(await buildPlayDetail(play), play.updated_at);
}

export async function getPublishedPlayList(): Promise<PublicPlaySummary[]> {
  const rows = await d1Query<PlayRow>(
    `SELECT id, title, slug, markdown, published, hidden, is_active, updated_at
     FROM plays
     WHERE published = 1 AND hidden = 0
     ORDER BY is_active DESC, updated_at DESC`,
  );

  return Promise.all(
    rows.map(async (row) => {
      const detail = await buildPlayDetail(row);

      return {
        id: row.id,
        title: row.title,
        slug: row.slug,
        excerpt: makeExcerpt(row.markdown),
        actorCount: detail.actors.length,
        isActive: toBool(row.is_active),
        version: computePlayVersion(detail),
        updatedAt: row.updated_at,
      };
    }),
  );
}

export async function getPublicPlayBySlug(slug: string) {
  const play = await d1First<PlayRow>(
    `SELECT id, title, slug, markdown, published, hidden, is_active, updated_at
     FROM plays
     WHERE slug = ? AND published = 1 AND hidden = 0
     LIMIT 1`,
    [slug],
  );

  if (!play) {
    return null;
  }

  return mapPublicPlay(await buildPlayDetail(play), play.updated_at);
}

export async function getPublicPlayById(id: string) {
  const play = await d1First<PlayRow>(
    `SELECT id, title, slug, markdown, published, hidden, is_active, updated_at
     FROM plays
     WHERE id = ? AND published = 1 AND hidden = 0
     LIMIT 1`,
    [id],
  );

  if (!play) {
    return null;
  }

  return mapPublicPlay(await buildPlayDetail(play), play.updated_at);
}

export async function createPlay(title: string, slug: string) {
  const id = crypto.randomUUID();

  await d1Execute(
    `INSERT INTO plays (id, title, slug, markdown, published, hidden, is_active)
     VALUES (?, ?, ?, '', 0, 0, 0)`,
    [id, title, slug],
  );

  return { id };
}

export async function updatePlay(id: string, title: string, slug: string, markdown: string) {
  await d1Execute(
    `UPDATE plays
     SET title = ?, slug = ?, markdown = ?, updated_at = CURRENT_TIMESTAMP
     WHERE id = ?
       AND (title <> ? OR slug <> ? OR markdown <> ?)`,
    [title, slug, markdown, id, title, slug, markdown],
  );
}

export async function updatePlayPublished(id: string, published: boolean) {
  await d1Execute(
    `UPDATE plays
     SET published = ?, is_active = CASE WHEN ? = 1 THEN is_active ELSE 0 END, updated_at = CURRENT_TIMESTAMP
     WHERE id = ?`,
    [published ? 1 : 0, published ? 1 : 0, id],
  );
}

export async function updatePlayHidden(id: string, hidden: boolean) {
  await d1Execute(
    `UPDATE plays
     SET hidden = ?, is_active = CASE WHEN ? = 1 THEN 0 ELSE is_active END, updated_at = CURRENT_TIMESTAMP
     WHERE id = ?`,
    [hidden ? 1 : 0, hidden ? 1 : 0, id],
  );
}

export async function setPlayActive(id: string, active: boolean) {
  if (active) {
    await d1Execute(`UPDATE plays SET is_active = 0, updated_at = CURRENT_TIMESTAMP WHERE is_active = 1`);
  }

  await d1Execute(
    `UPDATE plays
     SET is_active = ?, updated_at = CURRENT_TIMESTAMP
     WHERE id = ?`,
    [active ? 1 : 0, id],
  );
}

export async function createActor(playId: string, name: string) {
  await d1Execute(
    `INSERT INTO actors (id, play_id, name)
     VALUES (?, ?, ?)`,
    [crypto.randomUUID(), playId, name],
  );

  await touchPlay(playId);
}

export async function updateActorName(playId: string, actorId: string, name: string) {
  await d1Execute(
    `UPDATE actors
     SET name = ?
     WHERE id = ?
       AND play_id = ?
       AND name <> ?`,
    [name, actorId, playId, name],
  );

  await d1Execute(
    `UPDATE play_votes
     SET actor_name = ?, updated_at = CURRENT_TIMESTAMP
     WHERE play_id = ?
       AND actor_id = ?
       AND actor_name <> ?`,
    [name, playId, actorId, name],
  );

  await touchPlay(playId);
}

export async function deleteActor(playId: string, actorId: string) {
  await d1Execute(`DELETE FROM fragment_assignment_actors WHERE actor_id = ?`, [actorId]);
  await d1Execute(`DELETE FROM play_votes WHERE play_id = ? AND actor_id = ?`, [playId, actorId]);
  await d1Execute(`DELETE FROM actors WHERE id = ?`, [actorId]);
  await cleanupOrphanAssignments(playId);
  await touchPlay(playId);
}

export async function saveAssignment(
  playId: string,
  startOffset: number,
  endOffset: number,
  selectedText: string,
  actorIds: string[],
) {
  const existing = await d1First<{ id: string }>(
    `SELECT id
     FROM fragment_assignments
     WHERE play_id = ? AND start_offset = ? AND end_offset = ?
     LIMIT 1`,
    [playId, startOffset, endOffset],
  );

  const assignmentId = existing?.id ?? crypto.randomUUID();

  if (existing) {
    await d1Execute(
      `UPDATE fragment_assignments
       SET selected_text = ?
       WHERE id = ?`,
      [selectedText, assignmentId],
    );
  } else {
    await d1Execute(
      `INSERT INTO fragment_assignments (id, play_id, start_offset, end_offset, selected_text)
       VALUES (?, ?, ?, ?, ?)`,
      [assignmentId, playId, startOffset, endOffset, selectedText],
    );
  }

  await d1Execute(`DELETE FROM fragment_assignment_actors WHERE assignment_id = ?`, [assignmentId]);

  for (const actorId of actorIds) {
    await d1Execute(
      `INSERT INTO fragment_assignment_actors (assignment_id, actor_id)
       VALUES (?, ?)`,
      [assignmentId, actorId],
    );
  }

  await touchPlay(playId);
}

export async function deleteAssignment(playId: string, assignmentId: string) {
  await d1Execute(`DELETE FROM fragment_assignment_actors WHERE assignment_id = ?`, [assignmentId]);
  await d1Execute(`DELETE FROM fragment_assignments WHERE id = ?`, [assignmentId]);
  await touchPlay(playId);
}

export async function saveVote(
  playId: string,
  voteId: string,
  actorId: string,
  actorName: string,
  optionId: string,
  optionLabel: string,
  clientUpdatedAt: number,
) {
  await d1Execute(
    `INSERT INTO play_votes (
       play_id,
       vote_block_id,
       actor_id,
       actor_name,
       option_id,
       option_label,
       client_updated_at
     )
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(play_id, vote_block_id, actor_id) DO UPDATE SET
       actor_name = excluded.actor_name,
       option_id = excluded.option_id,
       option_label = excluded.option_label,
       client_updated_at = excluded.client_updated_at,
       updated_at = CURRENT_TIMESTAMP
     WHERE excluded.client_updated_at >= play_votes.client_updated_at`,
    [playId, voteId, actorId, actorName, optionId, optionLabel, clientUpdatedAt],
  );
}

export async function ensureUniqueSlug(baseValue: string, excludeId?: string) {
  const base = slugify(baseValue) || "obra";
  let candidate = base;
  let index = 2;

  while (await isSlugTaken(candidate, excludeId)) {
    candidate = `${base}-${index}`;
    index += 1;
  }

  return candidate;
}

export async function deletePlay(id: string) {
  await d1Execute(
    `DELETE FROM fragment_assignment_actors
     WHERE assignment_id IN (SELECT id FROM fragment_assignments WHERE play_id = ?)`,
    [id],
  );
  await d1Execute(`DELETE FROM fragment_assignments WHERE play_id = ?`, [id]);
  await d1Execute(`DELETE FROM play_votes WHERE play_id = ?`, [id]);
  await d1Execute(`DELETE FROM actors WHERE play_id = ?`, [id]);
  const meta = await d1Execute(`DELETE FROM plays WHERE id = ?`, [id]);
  return meta.changes > 0;
}

// ---------------------------------------------------------------------------
// Helpers used by the `obras` CLI (cli/obras.ts, lib/play-import.ts).
// ---------------------------------------------------------------------------

/** Resolves a play reference that may be either its id or its slug. */
export async function findPlayIdByRef(ref: string) {
  const value = ref.trim();

  if (!value) {
    return null;
  }

  const row =
    (await d1First<{ id: string }>(`SELECT id FROM plays WHERE id = ? LIMIT 1`, [value])) ??
    (await d1First<{ id: string }>(`SELECT id FROM plays WHERE slug = ? LIMIT 1`, [value.toLowerCase()]));

  return row?.id ?? null;
}

/** Like createPlay, but with a caller-chosen id (needed to build media keys before the insert). */
export async function createPlayWithId(id: string, title: string, slug: string, markdown = "") {
  await d1Execute(
    `INSERT INTO plays (id, title, slug, markdown, published, hidden, is_active)
     VALUES (?, ?, ?, ?, 0, 0, 0)`,
    [id, title, slug, markdown],
  );

  return { id };
}

/** Moves an existing assignment to a new range (used when the markdown changes). */
export async function updateAssignmentRange(
  playId: string,
  assignmentId: string,
  startOffset: number,
  endOffset: number,
  selectedText: string,
) {
  await d1Execute(
    `UPDATE fragment_assignments
     SET start_offset = ?, end_offset = ?, selected_text = ?
     WHERE id = ? AND play_id = ?`,
    [startOffset, endOffset, selectedText, assignmentId, playId],
  );
}

/** Deletes vote ballots of a play (all of them, or only those of one vote block). */
export async function deletePlayVotes(playId: string, voteBlockId?: string) {
  const meta = voteBlockId
    ? await d1Execute(`DELETE FROM play_votes WHERE play_id = ? AND vote_block_id = ?`, [playId, voteBlockId])
    : await d1Execute(`DELETE FROM play_votes WHERE play_id = ?`, [playId]);

  return meta.changes;
}

/** Raw markdown of every play (to know which media files are still referenced). */
export async function getAllPlayMarkdown() {
  return d1Query<{ id: string; slug: string; markdown: string }>(`SELECT id, slug, markdown FROM plays`);
}
