import type { ResultSetHeader, RowDataPacket } from "mysql2/promise";
import { pool } from "./pool";
import {
  ACTIVE_LISTED_BOOK_IDS,
  InventoryError,
  Queryable,
  deleteSaleInfoIfEmpty,
  deleteSeriesIfEmpty,
  getEntry,
  withTransaction,
} from "./inventory.repo";
import { toMoney } from "./sell.repo";
import { Listing, ListingDetail, ListingItem, ListingKind, ListingStatus, PickListItem } from "./types";

export interface ListingInput {
  title: string;
  kind: ListingKind;
  channel: string | null;
  /**
   * Never "sold" (a listing becomes sold only through markSold). Null keeps
   * the current status, or means "draft" for a new listing.
   */
  status: Exclude<ListingStatus, "sold"> | null;
  askingPrice: number | null;
  listedAt: string | null;
  notes: string | null;
}

/** The sale's figures; on an already-sold listing they're edited through updateListing. */
export interface SaleInput {
  soldPrice: number;
  fees: number | null;
  shippingCost: number | null;
  soldAt: string;
}

export interface ItemRequest {
  seriesId: number;
  issue: number;
  copies: number;
}

type Row = RowDataPacket & Record<string, any>;

// Each listing with its copy count, how many of those copies have left the
// inventory, and its summed estimates. A sold item's estimates were frozen
// into listing_items at the sale; an unsold one's come live from its issue.
const LISTING_SELECT = `
  SELECT l.id, l.title, l.kind, l.channel, l.status, l.asking_price, l.sold_price, l.fees, l.shipping_cost,
         DATE_FORMAT(l.listed_at, '%Y-%m-%d') AS listed_at, DATE_FORMAT(l.sold_at, '%Y-%m-%d') AS sold_at,
         l.notes, l.created_at,
         COALESCE(agg.items, 0) AS items, COALESCE(agg.missing, 0) AS missing, agg.est_low, agg.est_high
  FROM listings l
  LEFT JOIN (
    SELECT li.listing_fk, COUNT(*) AS items, SUM(li.book_fk IS NULL) AS missing,
           SUM(COALESCE(li.est_low, i.est_low)) AS est_low, SUM(COALESCE(li.est_high, i.est_high)) AS est_high
    FROM listing_items li
    LEFT JOIN books b ON b.id = li.book_fk
    LEFT JOIN issue_sale_info i ON i.series_fk = b.series_fk AND i.issue = b.issue
    GROUP BY li.listing_fk
  ) agg ON agg.listing_fk = l.id`;

function normalizeListing(row: Row): Listing {
  return {
    id: row.id,
    title: row.title,
    kind: row.kind,
    channel: row.channel ?? null,
    status: row.status,
    asking_price: toMoney(row.asking_price),
    sold_price: toMoney(row.sold_price),
    fees: toMoney(row.fees),
    shipping_cost: toMoney(row.shipping_cost),
    listed_at: row.listed_at ?? null,
    sold_at: row.sold_at ?? null,
    notes: row.notes ?? null,
    created_at: row.created_at,
    items: Number(row.items),
    missing: Number(row.missing),
    est_low: toMoney(row.est_low),
    est_high: toMoney(row.est_high),
  };
}

export async function listListings(): Promise<Listing[]> {
  const [rows] = await pool.query<Row[]>(`${LISTING_SELECT} ORDER BY l.created_at DESC, l.id DESC`);
  return rows.map(normalizeListing);
}

export async function getListing(id: number, db: Queryable = pool): Promise<ListingDetail | null> {
  const [rows] = await db.query<Row[]>(`${LISTING_SELECT} WHERE l.id = ?`, [id]);
  if (!rows[0]) return null;
  // While the copy is still in the inventory, show where it is now (it may
  // have been edited since it was added); afterwards, the snapshot.
  const [items] = await db.query<Row[]>(
    `SELECT li.id, li.book_fk AS book_id, b.series_fk AS series_id,
            COALESCE(s.publisher, li.publisher) AS publisher, COALESCE(s.title, li.series) AS series,
            COALESCE(b.issue, li.issue) AS issue, COALESCE(b.box, li.box) AS box,
            COALESCE(li.est_low, i.est_low) AS est_low, COALESCE(li.est_high, i.est_high) AS est_high
     FROM listing_items li
     LEFT JOIN books b ON b.id = li.book_fk
     LEFT JOIN series s ON s.id = b.series_fk
     LEFT JOIN issue_sale_info i ON i.series_fk = b.series_fk AND i.issue = b.issue
     WHERE li.listing_fk = ?
     ORDER BY box ASC, publisher ASC, series ASC, issue ASC, li.id ASC`,
    [id]
  );
  const itemList: ListingItem[] = items.map((r) => ({
    id: r.id,
    book_id: r.book_id ?? null,
    series_id: r.series_id ?? null,
    publisher: r.publisher,
    series: r.series,
    issue: r.issue,
    box: r.box,
    est_low: toMoney(r.est_low),
    est_high: toMoney(r.est_high),
  }));
  return { ...normalizeListing(rows[0]), item_list: itemList };
}

async function lockStatus(conn: Queryable, id: number): Promise<ListingStatus | null> {
  const [rows] = await conn.query<Row[]>("SELECT status FROM listings WHERE id = ? FOR UPDATE", [id]);
  return rows[0]?.status ?? null;
}

export async function createListing(input: ListingInput): Promise<ListingDetail> {
  const status = input.status ?? "draft";
  const [result] = await pool.query<ResultSetHeader>(
    `INSERT INTO listings (title, kind, channel, status, asking_price, listed_at, notes)
     VALUES (?, ?, ?, ?, ?, ?, ?)`,
    [
      input.title,
      input.kind,
      input.channel,
      status,
      input.askingPrice,
      input.listedAt ?? (status === "listed" ? todayUtc() : null),
      input.notes,
    ]
  );
  return (await getListing(result.insertId))!;
}

function todayUtc(): string {
  return new Date().toISOString().slice(0, 10);
}

/**
 * Edits a listing. An unsold listing can move between draft, listed and
 * withdrawn; a sold one stays sold, but its sale figures can be corrected
 * (`sale`). Returns null if the listing doesn't exist.
 */
export async function updateListing(
  id: number,
  input: ListingInput,
  sale: SaleInput | null = null
): Promise<ListingDetail | null> {
  return withTransaction(async (conn) => {
    const current = await lockStatus(conn, id);
    if (!current) return null;

    if (current === "sold") {
      await conn.query("UPDATE listings SET title = ?, kind = ?, channel = ?, asking_price = ?, listed_at = ?, notes = ? WHERE id = ?", [
        input.title,
        input.kind,
        input.channel,
        input.askingPrice,
        input.listedAt,
        input.notes,
        id,
      ]);
      if (sale) {
        await conn.query("UPDATE listings SET sold_price = ?, fees = ?, shipping_cost = ?, sold_at = ? WHERE id = ?", [
          sale.soldPrice,
          sale.fees,
          sale.shippingCost,
          sale.soldAt,
          id,
        ]);
      }
      return getListing(id, conn);
    }

    // Bringing a withdrawn listing back is only possible while none of its
    // copies has been put in another active listing in the meantime.
    const status = input.status ?? current;
    if (current === "withdrawn" && status !== "withdrawn") {
      const [rows] = await conn.query<Row[]>(
        `SELECT COUNT(*) AS n FROM listing_items li
         WHERE li.listing_fk = ? AND li.book_fk IN (${ACTIVE_LISTED_BOOK_IDS})`,
        [id]
      );
      if (Number(rows[0]?.n ?? 0) > 0) {
        throw new InventoryError("Some of this listing's copies are now in another listing. Remove them from one of the two first.");
      }
    }

    const listedAt = input.listedAt ?? (status === "listed" && current !== "listed" ? todayUtc() : null);
    await conn.query(
      `UPDATE listings SET title = ?, kind = ?, channel = ?, status = ?, asking_price = ?, listed_at = ?, notes = ?
       WHERE id = ?`,
      [input.title, input.kind, input.channel, status, input.askingPrice, listedAt, input.notes, id]
    );
    return getListing(id, conn);
  });
}

/** Deletes an unsold listing, which frees its copies. Returns false if it doesn't exist. */
export async function deleteListing(id: number): Promise<boolean> {
  return withTransaction(async (conn) => {
    const current = await lockStatus(conn, id);
    if (!current) return false;
    if (current === "sold") throw new InventoryError("A sold listing is the record of a sale and can't be deleted.");
    await conn.query("DELETE FROM listings WHERE id = ?", [id]);
    return true;
  });
}

/**
 * Puts copies into a draft or listed listing: for each requested issue, the
 * given number of its copies that aren't already in an active listing.
 * Returns null if the listing doesn't exist.
 */
export async function addItems(listingId: number, requests: ItemRequest[]): Promise<ListingDetail | null> {
  return withTransaction(async (conn) => {
    const current = await lockStatus(conn, listingId);
    if (!current) return null;
    if (current !== "draft" && current !== "listed") {
      throw new InventoryError(`Comics can only be added to a draft or listed listing, and this one is ${current}.`);
    }

    for (const req of requests) {
      const [free] = await conn.query<Row[]>(
        `SELECT b.id, b.box, b.issue, s.publisher, s.title
         FROM books b JOIN series s ON s.id = b.series_fk
         WHERE b.series_fk = ? AND b.issue = ? AND b.id NOT IN (${ACTIVE_LISTED_BOOK_IDS})
         ORDER BY b.id ASC LIMIT ? FOR UPDATE`,
        [req.seriesId, req.issue, req.copies]
      );
      if (free.length < req.copies) {
        const entry = await getEntry(req.seriesId, req.issue, conn);
        if (!entry) throw new InventoryError("One of those issues is no longer in the inventory.", 404);
        const name = `${entry.series} #${req.issue}`;
        throw new InventoryError(
          free.length === 0
            ? `Every copy of ${name} is already in a listing.`
            : `Only ${free.length} cop${free.length === 1 ? "y" : "ies"} of ${name} ${free.length === 1 ? "isn't" : "aren't"} already in a listing.`
        );
      }
      await conn.query("INSERT INTO listing_items (listing_fk, book_fk, publisher, series, issue, box) VALUES ?", [
        free.map((b) => [listingId, b.id, b.publisher, b.title, b.issue, b.box]),
      ]);
    }
    return getListing(listingId, conn);
  });
}

/** Takes one copy back out of an unsold listing. Returns false if there's no such item. */
export async function removeItem(listingId: number, itemId: number): Promise<boolean> {
  return withTransaction(async (conn) => {
    const current = await lockStatus(conn, listingId);
    if (!current) return false;
    if (current === "sold") throw new InventoryError("Items can't be removed from a sold listing.");
    const [result] = await conn.query<ResultSetHeader>("DELETE FROM listing_items WHERE id = ? AND listing_fk = ?", [
      itemId,
      listingId,
    ]);
    return result.affectedRows > 0;
  });
}

/**
 * Records the sale of a draft or listed listing and removes its copies from
 * the inventory, cleaning up any issue or series that leaves empty. The items
 * keep a snapshot of what they were and their estimates at the time.
 * Returns null if the listing doesn't exist.
 */
export async function markSold(id: number, sale: SaleInput): Promise<ListingDetail | null> {
  return withTransaction(async (conn) => {
    const current = await lockStatus(conn, id);
    if (!current) return null;
    if (current === "sold") throw new InventoryError("This listing is already sold.");
    if (current === "withdrawn") throw new InventoryError("Move this listing back to draft or listed before marking it sold.");

    // Freeze each copy's current details before its books row goes away.
    await conn.query(
      `UPDATE listing_items li
       JOIN books b ON b.id = li.book_fk
       JOIN series s ON s.id = b.series_fk
       LEFT JOIN issue_sale_info i ON i.series_fk = b.series_fk AND i.issue = b.issue
       SET li.publisher = s.publisher, li.series = s.title, li.issue = b.issue, li.box = b.box,
           li.est_low = i.est_low, li.est_high = i.est_high
       WHERE li.listing_fk = ?`,
      [id]
    );
    const [books] = await conn.query<Row[]>(
      "SELECT b.id, b.series_fk, b.issue FROM listing_items li JOIN books b ON b.id = li.book_fk WHERE li.listing_fk = ?",
      [id]
    );
    if (books.length === 0) throw new InventoryError("This listing has no comics in the inventory to sell.");

    // Selected first and deleted by id: a multi-table DELETE joined through
    // listing_items would trip over the ON DELETE SET NULL cascade into it.
    await conn.query("DELETE FROM books WHERE id IN (?)", [books.map((b) => b.id)]);

    const issues = new Map<string, { seriesId: number; issue: number }>();
    for (const b of books) issues.set(`${b.series_fk}/${b.issue}`, { seriesId: b.series_fk, issue: b.issue });
    for (const { seriesId, issue } of issues.values()) await deleteSaleInfoIfEmpty(conn, seriesId, issue);
    for (const seriesId of new Set(books.map((b) => b.series_fk as number))) await deleteSeriesIfEmpty(conn, seriesId);

    await conn.query(
      "UPDATE listings SET status = 'sold', sold_price = ?, fees = ?, shipping_cost = ?, sold_at = ? WHERE id = ?",
      [sale.soldPrice, sale.fees, sale.shippingCost, sale.soldAt, id]
    );
    return getListing(id, conn);
  });
}

/** Every copy that's in a draft or listed listing, in the order to pull them: by box, then reading order. */
export async function pickList(): Promise<PickListItem[]> {
  const [rows] = await pool.query<Row[]>(
    `SELECT li.id AS item_id, l.id AS listing_id, l.title AS listing_title, l.status,
            b.box, s.publisher, s.title AS series, b.issue
     FROM listing_items li
     JOIN listings l ON l.id = li.listing_fk
     JOIN books b ON b.id = li.book_fk
     JOIN series s ON s.id = b.series_fk
     WHERE l.status IN ('draft', 'listed')
     ORDER BY b.box ASC, s.publisher ASC, s.title ASC, b.issue ASC, li.id ASC`
  );
  return rows.map((r) => ({
    item_id: r.item_id,
    listing_id: r.listing_id,
    listing_title: r.listing_title,
    status: r.status,
    box: r.box,
    publisher: r.publisher,
    series: r.series,
    issue: r.issue,
  }));
}
