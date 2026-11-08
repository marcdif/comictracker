import type { RowDataPacket } from "mysql2/promise";
import { pool } from "./pool";
import type { Queryable } from "./inventory.repo";
import { SaleTier, SellEntry } from "./types";

export interface SaleInfoInput {
  tier: SaleTier | null;
  estLow: number | null;
  estHigh: number | null;
  note: string | null;
}

type SellRow = RowDataPacket & Record<string, any>;

// The inventory grouping (see ENTRY_SELECT in inventory.repo.ts) joined to
// each issue's sale notes and to the copies that are already in a listing.
const SELL_SELECT = `
  SELECT s.id AS series_id, s.publisher, s.title AS series, b.issue, MIN(b.box) AS box, COUNT(*) AS copies,
         COUNT(a.book_fk) AS listed, GROUP_CONCAT(DISTINCT a.listing_fk) AS listing_ids,
         MIN(i.tier) AS tier, MIN(i.est_low) AS est_low, MIN(i.est_high) AS est_high, MIN(i.note) AS note
  FROM books b
  JOIN series s ON s.id = b.series_fk
  LEFT JOIN issue_sale_info i ON i.series_fk = b.series_fk AND i.issue = b.issue
  LEFT JOIN (
    SELECT li.book_fk, li.listing_fk FROM listing_items li JOIN listings l ON l.id = li.listing_fk
    WHERE l.status IN ('draft', 'listed') AND li.book_fk IS NOT NULL
  ) a ON a.book_fk = b.id`;
const SELL_GROUP = "GROUP BY s.id, s.publisher, s.title, b.issue";

/** DECIMAL columns arrive as strings; null stays null. */
export function toMoney(value: unknown): number | null {
  return value === null || value === undefined ? null : Number(value);
}

function normalizeSellEntry(row: SellRow): SellEntry {
  return {
    series_id: row.series_id,
    publisher: row.publisher,
    series: row.series,
    issue: row.issue,
    box: row.box,
    copies: Number(row.copies),
    listed: Number(row.listed),
    listing_ids: row.listing_ids ? String(row.listing_ids).split(",").map(Number) : [],
    tier: row.tier ?? null,
    est_low: toMoney(row.est_low),
    est_high: toMoney(row.est_high),
    note: row.note ?? null,
  };
}

export async function listSellEntries(): Promise<SellEntry[]> {
  const [rows] = await pool.query<SellRow[]>(`${SELL_SELECT} ${SELL_GROUP} ORDER BY s.publisher ASC, s.title ASC, b.issue ASC`);
  return rows.map(normalizeSellEntry);
}

export async function getSellEntry(seriesId: number, issue: number, db: Queryable = pool): Promise<SellEntry | null> {
  const [rows] = await db.query<SellRow[]>(`${SELL_SELECT} WHERE b.series_fk = ? AND b.issue = ? ${SELL_GROUP}`, [
    seriesId,
    issue,
  ]);
  return rows[0] ? normalizeSellEntry(rows[0]) : null;
}

/** Sets an issue's tier, estimates and note. Returns null if the issue isn't in the inventory. */
export async function setSaleInfo(seriesId: number, issue: number, info: SaleInfoInput): Promise<SellEntry | null> {
  if (!(await getSellEntry(seriesId, issue))) return null;
  await pool.query(
    `INSERT INTO issue_sale_info (series_fk, issue, tier, est_low, est_high, note) VALUES (?, ?, ?, ?, ?, ?)
     ON DUPLICATE KEY UPDATE tier = ?, est_low = ?, est_high = ?, note = ?`,
    [seriesId, issue, info.tier, info.estLow, info.estHigh, info.note, info.tier, info.estLow, info.estHigh, info.note]
  );
  return getSellEntry(seriesId, issue);
}

/**
 * Sets the tier of many issues at once, leaving their estimates and notes
 * alone. Pairs that aren't in the inventory are skipped (the SELECT finds no
 * books for them). Returns how many issues it touched.
 */
export async function setTierBulk(entries: Array<{ seriesId: number; issue: number }>, tier: SaleTier | null): Promise<number> {
  if (entries.length === 0) return 0;
  const pairs = entries.map((e) => [e.seriesId, e.issue]);
  await pool.query(
    `INSERT INTO issue_sale_info (series_fk, issue, tier)
     SELECT DISTINCT series_fk, issue, ? FROM books WHERE (series_fk, issue) IN (?)
     ON DUPLICATE KEY UPDATE tier = ?`,
    [tier, pairs, tier]
  );
  // affectedRows counts an updated row twice, so count the matched issues instead.
  const [rows] = await pool.query<RowDataPacket[]>(
    "SELECT COUNT(DISTINCT series_fk, issue) AS n FROM books WHERE (series_fk, issue) IN (?)",
    [pairs]
  );
  return Number(rows[0]?.n ?? 0);
}
