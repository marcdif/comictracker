import type { PoolConnection, ResultSetHeader, RowDataPacket } from "mysql2/promise";
import { pool } from "./pool";
import { InventoryEntry, Series } from "./types";

/**
 * A business-rule violation (as opposed to a database failure) — the route
 * layer turns these into a 4xx with `message` shown to the user as-is.
 */
export class InventoryError extends Error {
  constructor(message: string, readonly status = 409) {
    super(message);
  }
}

export interface EntryInput {
  publisher: string;
  series: string;
  issue: number;
  box: string;
  copies: number;
}

export type Queryable = Pick<PoolConnection, "query">;
type EntryRow = InventoryEntry & RowDataPacket;
type SeriesRow = Series & RowDataPacket;

// One row per (series, issue). Every copy of an issue is meant to sit in the
// same box (addCopies/updateEntry enforce it), so MIN(box) just picks that
// one box — it only matters for legacy rows that predate the rule.
const ENTRY_SELECT = `
  SELECT s.id AS series_id, s.publisher, s.title AS series, b.issue, MIN(b.box) AS box, COUNT(*) AS copies
  FROM books b
  JOIN series s ON s.id = b.series_fk`;
const ENTRY_GROUP = "GROUP BY s.id, s.publisher, s.title, b.issue";

/** The ids of copies in a draft or listed listing — copies that are spoken for. */
export const ACTIVE_LISTED_BOOK_IDS = `
  SELECT li.book_fk FROM listing_items li JOIN listings l ON l.id = li.listing_fk
  WHERE l.status IN ('draft', 'listed') AND li.book_fk IS NOT NULL`;

// When removing some but not all copies of an issue, take the ones that
// aren't in a listing first, so trimming the count doesn't pull a copy out
// from under a listing while a free one is still on the shelf.
const UNLISTED_FIRST = `ORDER BY id IN (${ACTIVE_LISTED_BOOK_IDS}) ASC`;

function normalizeEntry(row: EntryRow): InventoryEntry {
  return {
    series_id: row.series_id,
    publisher: row.publisher,
    series: row.series,
    issue: row.issue,
    box: row.box,
    copies: Number(row.copies),
  };
}

export async function listInventory(): Promise<InventoryEntry[]> {
  const [rows] = await pool.query<EntryRow[]>(
    `${ENTRY_SELECT} ${ENTRY_GROUP} ORDER BY s.publisher ASC, s.title ASC, b.issue ASC`
  );
  return rows.map(normalizeEntry);
}

export async function getEntry(seriesId: number, issue: number, db: Queryable = pool): Promise<InventoryEntry | null> {
  const [rows] = await db.query<EntryRow[]>(`${ENTRY_SELECT} WHERE s.id = ? AND b.issue = ? ${ENTRY_GROUP}`, [
    seriesId,
    issue,
  ]);
  return rows[0] ? normalizeEntry(rows[0]) : null;
}

/** Every series with its publisher — feeds the add/edit form's autocomplete. */
export async function listSeries(): Promise<Series[]> {
  const [rows] = await pool.query<SeriesRow[]>("SELECT id, title, publisher FROM series ORDER BY title ASC");
  return rows;
}

export async function listPublishers(): Promise<string[]> {
  const [rows] = await pool.query<RowDataPacket[]>("SELECT DISTINCT publisher FROM series ORDER BY publisher ASC");
  return rows.map((r) => r.publisher);
}

export async function withTransaction<T>(fn: (conn: PoolConnection) => Promise<T>): Promise<T> {
  const conn = await pool.getConnection();
  try {
    await conn.beginTransaction();
    const result = await fn(conn);
    await conn.commit();
    return result;
  } catch (err) {
    await conn.rollback();
    throw err;
  } finally {
    conn.release();
  }
}

async function findSeriesByTitle(conn: Queryable, title: string): Promise<Series | null> {
  const [rows] = await conn.query<SeriesRow[]>("SELECT id, title, publisher FROM series WHERE title = ? FOR UPDATE", [title]);
  return rows[0] ?? null;
}

function sameText(a: string, b: string): boolean {
  // Matches the tables' case-insensitive utf8mb4_general_ci collation.
  return a.localeCompare(b, undefined, { sensitivity: "accent" }) === 0;
}

/**
 * Resolves the series an entry should be filed under, creating it if needed.
 * `series.title` is unique, so a title already filed under a different
 * publisher is a conflict — except when it's the entry's own current series
 * (`ownSeriesId`), in which case the publisher is corrected for the whole series.
 */
async function resolveSeries(conn: Queryable, title: string, publisher: string, ownSeriesId?: number): Promise<number> {
  const existing = await findSeriesByTitle(conn, title);
  if (!existing) {
    const [result] = await conn.query<ResultSetHeader>("INSERT INTO series (title, publisher) VALUES (?, ?)", [title, publisher]);
    return result.insertId;
  }
  if (existing.id === ownSeriesId) {
    // Also covers a capitalization fix to the title, which the
    // case-insensitive lookup above matched back to this same series.
    if (existing.publisher !== publisher || existing.title !== title) {
      await conn.query("UPDATE series SET title = ?, publisher = ? WHERE id = ?", [title, publisher, existing.id]);
    }
  } else if (existing.publisher !== publisher) {
    if (!sameText(existing.publisher, publisher)) {
      throw new InventoryError(`"${existing.title}" is already filed under publisher "${existing.publisher}".`);
    }
  }
  return existing.id;
}

/** Deletes a series once its last book is gone, mirroring the original ComicTracker's cleanup. */
export async function deleteSeriesIfEmpty(conn: Queryable, seriesId: number): Promise<void> {
  await conn.query("DELETE FROM series WHERE id = ? AND NOT EXISTS (SELECT 1 FROM books WHERE series_fk = ?)", [
    seriesId,
    seriesId,
  ]);
}

/** Drops an issue's sale notes once its last copy is gone. */
export async function deleteSaleInfoIfEmpty(conn: Queryable, seriesId: number, issue: number): Promise<void> {
  await conn.query(
    "DELETE FROM issue_sale_info WHERE series_fk = ? AND issue = ? AND NOT EXISTS (SELECT 1 FROM books WHERE series_fk = ? AND issue = ?)",
    [seriesId, issue, seriesId, issue]
  );
}

async function insertCopies(conn: Queryable, seriesId: number, issue: number, box: string, copies: number): Promise<void> {
  if (copies <= 0) return;
  const values = Array.from({ length: copies }, () => [seriesId, issue, box]);
  await conn.query("INSERT INTO books (series_fk, issue, box) VALUES ?", [values]);
}

async function currentBox(conn: Queryable, seriesId: number, issue: number): Promise<{ box: string; copies: number } | null> {
  const [rows] = await conn.query<RowDataPacket[]>(
    "SELECT MIN(box) AS box, COUNT(*) AS copies FROM books WHERE series_fk = ? AND issue = ? FOR UPDATE",
    [seriesId, issue]
  );
  const copies = Number(rows[0]?.copies ?? 0);
  return copies > 0 ? { box: rows[0].box, copies } : null;
}

/**
 * Adds copies of an issue, creating its series if this is the first issue
 * of it. Adding to an issue already in the inventory just adds more copies,
 * but only into the box it's already in.
 */
export async function addCopies(input: EntryInput): Promise<InventoryEntry> {
  return withTransaction(async (conn) => {
    const seriesId = await resolveSeries(conn, input.series, input.publisher);
    const existing = await currentBox(conn, seriesId, input.issue);
    if (existing && existing.box !== input.box) {
      throw new InventoryError(
        `${input.series} #${input.issue} is already in Box ${existing.box} — the same issue can't be in multiple boxes.`
      );
    }
    await insertCopies(conn, seriesId, input.issue, input.box, input.copies);
    return (await getEntry(seriesId, input.issue, conn))!;
  });
}

/** Removes one copy. Returns the updated entry, or null if that was the last copy (or it didn't exist). */
export async function removeCopy(seriesId: number, issue: number): Promise<{ found: boolean; entry: InventoryEntry | null }> {
  return withTransaction(async (conn) => {
    const [result] = await conn.query<ResultSetHeader>(
      `DELETE FROM books WHERE series_fk = ? AND issue = ? ${UNLISTED_FIRST} LIMIT 1`,
      [seriesId, issue]
    );
    if (result.affectedRows === 0) return { found: false, entry: null };
    await deleteSaleInfoIfEmpty(conn, seriesId, issue);
    await deleteSeriesIfEmpty(conn, seriesId);
    return { found: true, entry: await getEntry(seriesId, issue, conn) };
  });
}

/** Removes every copy of an issue. Returns false if there were none. */
export async function deleteEntry(seriesId: number, issue: number): Promise<boolean> {
  return withTransaction(async (conn) => {
    const [result] = await conn.query<ResultSetHeader>("DELETE FROM books WHERE series_fk = ? AND issue = ?", [seriesId, issue]);
    if (result.affectedRows === 0) return false;
    await deleteSaleInfoIfEmpty(conn, seriesId, issue);
    await deleteSeriesIfEmpty(conn, seriesId);
    return true;
  });
}

/**
 * Rewrites an entry in place: moves its copies to a different series/issue
 * number and/or box, and adds or removes copies to reach `input.copies`.
 * Returns null if the entry doesn't exist.
 */
export async function updateEntry(seriesId: number, issue: number, input: EntryInput): Promise<InventoryEntry | null> {
  return withTransaction(async (conn) => {
    const current = await currentBox(conn, seriesId, issue);
    if (!current) return null;

    const targetSeriesId = await resolveSeries(conn, input.series, input.publisher, seriesId);
    const isMove = targetSeriesId !== seriesId || input.issue !== issue;
    if (isMove) {
      const clash = await currentBox(conn, targetSeriesId, input.issue);
      if (clash) {
        throw new InventoryError(
          `${input.series} #${input.issue} is already in the inventory (Box ${clash.box}) — edit that entry instead.`
        );
      }
    }

    await conn.query("UPDATE books SET series_fk = ?, issue = ?, box = ? WHERE series_fk = ? AND issue = ?", [
      targetSeriesId,
      input.issue,
      input.box,
      seriesId,
      issue,
    ]);
    if (isMove) {
      // The sale notes follow the issue. Clear any stale row at the target
      // first (the target holds no copies — the clash check above ensures it).
      await conn.query("DELETE FROM issue_sale_info WHERE series_fk = ? AND issue = ?", [targetSeriesId, input.issue]);
      await conn.query("UPDATE issue_sale_info SET series_fk = ?, issue = ? WHERE series_fk = ? AND issue = ?", [
        targetSeriesId,
        input.issue,
        seriesId,
        issue,
      ]);
    }

    const diff = input.copies - current.copies;
    if (diff > 0) {
      await insertCopies(conn, targetSeriesId, input.issue, input.box, diff);
    } else if (diff < 0) {
      await conn.query(`DELETE FROM books WHERE series_fk = ? AND issue = ? ${UNLISTED_FIRST} LIMIT ?`, [
        targetSeriesId,
        input.issue,
        -diff,
      ]);
    }

    if (targetSeriesId !== seriesId) await deleteSeriesIfEmpty(conn, seriesId);
    return getEntry(targetSeriesId, input.issue, conn);
  });
}
