import { Router } from "express";
import { handle, parseInteger } from "./inventory";
import { listSellEntries, setSaleInfo, setTierBulk, SaleInfoInput } from "../../db/sell.repo";
import {
  listListings,
  getListing,
  createListing,
  updateListing,
  deleteListing,
  addItems,
  removeItem,
  markSold,
  pickList,
  ListingInput,
  SaleInput,
  ItemRequest,
} from "../../db/listings.repo";
import { ListingKind, SaleTier } from "../../db/types";

export const sellingRouter = Router();

const TIERS: SaleTier[] = ["key", "run", "bulk"];
const KINDS: ListingKind[] = ["single", "lot", "bulk"];
const EDITABLE_STATUSES = ["draft", "listed", "withdrawn"] as const;
const MAX_MONEY = 99_999_999.99; // DECIMAL(10,2)
const MAX_NOTE_LENGTH = 255; // issue_sale_info.note
const MAX_TITLE_LENGTH = 128; // listings.title
const MAX_CHANNEL_LENGTH = 32; // listings.channel
const MAX_NOTES_LENGTH = 5000;
const MAX_BULK_ENTRIES = 10_000;
const MAX_COPIES = 100;

type Result<T> = { value: T } | { error: string };

const isBlank = (v: unknown) => v === undefined || v === null || (typeof v === "string" && v.trim() === "");

/** A blank value is null; anything else must be a non-negative amount, kept to the cent. */
function parseMoney(value: unknown, label: string): Result<number | null> {
  if (isBlank(value)) return { value: null };
  const n = typeof value === "string" ? Number(value.trim().replace(/^\$/, "").replace(/,/g, "")) : value;
  if (typeof n !== "number" || !Number.isFinite(n) || n < 0 || n > MAX_MONEY) {
    return { error: `${label} must be a dollar amount of 0 or more.` };
  }
  return { value: Math.round(n * 100) / 100 };
}

/** A blank value is null; anything else must be a real YYYY-MM-DD date. */
function parseDate(value: unknown, label: string): Result<string | null> {
  if (isBlank(value)) return { value: null };
  const s = String(value).trim();
  const date = new Date(`${s}T00:00:00Z`);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s) || Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== s) {
    return { error: `${label} must be a date (YYYY-MM-DD).` };
  }
  return { value: s };
}

function optionalText(value: unknown): string | null {
  const s = isBlank(value) ? "" : String(value).trim();
  return s || null;
}

/** Validates the Sell page's per-issue edit. Pure — never touches the database. */
export function parseSaleInfoInput(body: unknown): Result<SaleInfoInput> {
  const b = (body ?? {}) as Record<string, unknown>;
  const tier = isBlank(b.tier) ? null : String(b.tier);
  if (tier !== null && !TIERS.includes(tier as SaleTier)) return { error: "Tier must be key, run, or bulk." };
  const estLow = parseMoney(b.estLow, "The low estimate");
  if ("error" in estLow) return estLow;
  const estHigh = parseMoney(b.estHigh, "The high estimate");
  if ("error" in estHigh) return estHigh;
  if (estLow.value !== null && estHigh.value !== null && estLow.value > estHigh.value) {
    return { error: "The low estimate can't be more than the high estimate." };
  }
  const note = optionalText(b.note);
  if (note && note.length > MAX_NOTE_LENGTH) return { error: `Note must be at most ${MAX_NOTE_LENGTH} characters.` };
  return { value: { tier: tier as SaleTier | null, estLow: estLow.value, estHigh: estHigh.value, note } };
}

/** Parses a list of `{ seriesId, issue }` (plus `copies` when `withCopies`). */
function parseEntryList<T extends boolean>(
  list: unknown,
  withCopies: T
): Result<Array<T extends true ? ItemRequest : { seriesId: number; issue: number }>> {
  if (!Array.isArray(list) || list.length === 0) return { error: "Pick at least one issue." };
  if (list.length > MAX_BULK_ENTRIES) return { error: `Pick at most ${MAX_BULK_ENTRIES} issues at a time.` };
  const out: any[] = [];
  for (const item of list) {
    const e = (item ?? {}) as Record<string, unknown>;
    const seriesId = parseInteger(e.seriesId);
    const issue = parseInteger(e.issue);
    if (seriesId === null || issue === null) return { error: "Each issue needs a seriesId and an issue number." };
    if (!withCopies) {
      out.push({ seriesId, issue });
      continue;
    }
    const copies = isBlank(e.copies) ? 1 : parseInteger(e.copies);
    if (copies === null || copies < 1 || copies > MAX_COPIES) {
      return { error: `Copies must be a whole number from 1 to ${MAX_COPIES}.` };
    }
    out.push({ seriesId, issue, copies });
  }
  return { value: out };
}

export function parseBulkTierInput(body: unknown): Result<{ entries: Array<{ seriesId: number; issue: number }>; tier: SaleTier | null }> {
  const b = (body ?? {}) as Record<string, unknown>;
  const tier = isBlank(b.tier) ? null : String(b.tier);
  if (tier !== null && !TIERS.includes(tier as SaleTier)) return { error: "Tier must be key, run, or bulk." };
  const entries = parseEntryList(b.entries, false);
  if ("error" in entries) return entries;
  return { value: { entries: entries.value, tier: tier as SaleTier | null } };
}

export function parseItemsInput(body: unknown): Result<ItemRequest[]> {
  return parseEntryList(((body ?? {}) as Record<string, unknown>).entries, true);
}

/** Validates a listing's fields. Pure — never touches the database. */
export function parseListingInput(body: unknown): Result<ListingInput> {
  const b = (body ?? {}) as Record<string, unknown>;
  const title = String(b.title ?? "").trim();
  if (!title) return { error: "Title is required." };
  if (title.length > MAX_TITLE_LENGTH) return { error: `Title must be at most ${MAX_TITLE_LENGTH} characters.` };

  const kind = isBlank(b.kind) ? "single" : String(b.kind);
  if (!KINDS.includes(kind as ListingKind)) return { error: "Kind must be single, lot, or bulk." };

  const channel = optionalText(b.channel);
  if (channel && channel.length > MAX_CHANNEL_LENGTH) return { error: `Channel must be at most ${MAX_CHANNEL_LENGTH} characters.` };

  const status = isBlank(b.status) ? null : String(b.status);
  if (status === "sold") return { error: "Use Mark sold to record a sale." };
  if (status !== null && !(EDITABLE_STATUSES as readonly string[]).includes(status)) {
    return { error: "Status must be draft, listed, or withdrawn." };
  }

  const askingPrice = parseMoney(b.askingPrice, "Asking price");
  if ("error" in askingPrice) return askingPrice;
  const listedAt = parseDate(b.listedAt, "Listed date");
  if ("error" in listedAt) return listedAt;

  const notes = optionalText(b.notes);
  if (notes && notes.length > MAX_NOTES_LENGTH) return { error: `Notes must be at most ${MAX_NOTES_LENGTH} characters.` };

  return {
    value: {
      title,
      kind: kind as ListingKind,
      channel,
      status: status as ListingInput["status"],
      askingPrice: askingPrice.value,
      listedAt: listedAt.value,
      notes,
    },
  };
}

/** Validates a sale's figures. The date defaults to today (UTC). */
export function parseSaleInput(body: unknown): Result<SaleInput> {
  const b = (body ?? {}) as Record<string, unknown>;
  const soldPrice = parseMoney(b.soldPrice, "Sold price");
  if ("error" in soldPrice) return soldPrice;
  if (soldPrice.value === null) return { error: "Sold price is required." };
  const fees = parseMoney(b.fees, "Fees");
  if ("error" in fees) return fees;
  const shippingCost = parseMoney(b.shippingCost, "Shipping cost");
  if ("error" in shippingCost) return shippingCost;
  const soldAt = parseDate(b.soldAt, "Sold date");
  if ("error" in soldAt) return soldAt;
  return {
    value: {
      soldPrice: soldPrice.value,
      fees: fees.value,
      shippingCost: shippingCost.value,
      soldAt: soldAt.value ?? new Date().toISOString().slice(0, 10),
    },
  };
}

const notFound = (res: import("express").Response) => res.status(404).json({ error: "Not found" });

// --- Sell page ---

sellingRouter.get(
  "/sell",
  handle(async (_req, res) => {
    res.json(await listSellEntries());
  })
);

sellingRouter.post(
  "/sell/bulk-tier",
  handle(async (req, res) => {
    const parsed = parseBulkTierInput(req.body);
    if ("error" in parsed) {
      res.status(400).json({ error: parsed.error });
      return;
    }
    res.json({ updated: await setTierBulk(parsed.value.entries, parsed.value.tier) });
  })
);

sellingRouter.put(
  "/sell/:seriesId/:issue",
  handle(async (req, res) => {
    const seriesId = parseInteger(req.params.seriesId);
    const issue = parseInteger(req.params.issue);
    if (seriesId === null || issue === null) {
      notFound(res);
      return;
    }
    const parsed = parseSaleInfoInput(req.body);
    if ("error" in parsed) {
      res.status(400).json({ error: parsed.error });
      return;
    }
    const entry = await setSaleInfo(seriesId, issue, parsed.value);
    if (!entry) {
      notFound(res);
      return;
    }
    res.json(entry);
  })
);

// --- Listings ---

sellingRouter.get(
  "/listings",
  handle(async (_req, res) => {
    res.json(await listListings());
  })
);

// Registered before /listings/:id so "pick-list" isn't taken for an id.
sellingRouter.get(
  "/listings/pick-list",
  handle(async (_req, res) => {
    res.json(await pickList());
  })
);

sellingRouter.post(
  "/listings",
  handle(async (req, res) => {
    const parsed = parseListingInput(req.body);
    if ("error" in parsed) {
      res.status(400).json({ error: parsed.error });
      return;
    }
    res.status(201).json(await createListing(parsed.value));
  })
);

sellingRouter.get(
  "/listings/:id",
  handle(async (req, res) => {
    const id = parseInteger(req.params.id);
    const listing = id === null ? null : await getListing(id);
    if (!listing) {
      notFound(res);
      return;
    }
    res.json(listing);
  })
);

// Edits a listing. On a sold listing, the body may also carry corrected
// sale figures (soldPrice, fees, shippingCost, soldAt).
sellingRouter.patch(
  "/listings/:id",
  handle(async (req, res) => {
    const id = parseInteger(req.params.id);
    if (id === null) {
      notFound(res);
      return;
    }
    const parsed = parseListingInput(req.body);
    if ("error" in parsed) {
      res.status(400).json({ error: parsed.error });
      return;
    }
    let sale: SaleInput | null = null;
    if (!isBlank(req.body?.soldPrice)) {
      const parsedSale = parseSaleInput(req.body);
      if ("error" in parsedSale) {
        res.status(400).json({ error: parsedSale.error });
        return;
      }
      sale = parsedSale.value;
    }
    const listing = await updateListing(id, parsed.value, sale);
    if (!listing) {
      notFound(res);
      return;
    }
    res.json(listing);
  })
);

sellingRouter.delete(
  "/listings/:id",
  handle(async (req, res) => {
    const id = parseInteger(req.params.id);
    if (id === null || !(await deleteListing(id))) {
      notFound(res);
      return;
    }
    res.status(204).end();
  })
);

sellingRouter.post(
  "/listings/:id/items",
  handle(async (req, res) => {
    const id = parseInteger(req.params.id);
    if (id === null) {
      notFound(res);
      return;
    }
    const parsed = parseItemsInput(req.body);
    if ("error" in parsed) {
      res.status(400).json({ error: parsed.error });
      return;
    }
    const listing = await addItems(id, parsed.value);
    if (!listing) {
      notFound(res);
      return;
    }
    res.json(listing);
  })
);

sellingRouter.delete(
  "/listings/:id/items/:itemId",
  handle(async (req, res) => {
    const id = parseInteger(req.params.id);
    const itemId = parseInteger(req.params.itemId);
    if (id === null || itemId === null || !(await removeItem(id, itemId))) {
      notFound(res);
      return;
    }
    res.status(204).end();
  })
);

// Records the sale and removes the listing's copies from the inventory.
sellingRouter.post(
  "/listings/:id/sell",
  handle(async (req, res) => {
    const id = parseInteger(req.params.id);
    if (id === null) {
      notFound(res);
      return;
    }
    const parsed = parseSaleInput(req.body);
    if ("error" in parsed) {
      res.status(400).json({ error: parsed.error });
      return;
    }
    const listing = await markSold(id, parsed.value);
    if (!listing) {
      notFound(res);
      return;
    }
    res.json(listing);
  })
);
