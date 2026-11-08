import { Router, Request, Response, NextFunction } from "express";
import {
  listInventory,
  getEntry,
  listSeries,
  listPublishers,
  addCopies,
  removeCopy,
  deleteEntry,
  updateEntry,
  InventoryError,
  EntryInput,
} from "../../db/inventory.repo";

export const inventoryRouter = Router();

const MAX_TEXT_LENGTH = 64; // series.title / series.publisher are varchar(64)
const MAX_COPIES = 100;
const INT_MIN = -2147483648; // books.issue is a signed int(11) — #0 and #-1 issues exist
const INT_MAX = 2147483647;

export function parseInteger(value: unknown): number | null {
  if (typeof value === "string" && value.trim() !== "") value = Number(value.trim());
  return typeof value === "number" && Number.isInteger(value) ? value : null;
}

/** Validates and normalizes an add/edit payload. Pure — never touches the database. */
export function parseEntryInput(body: unknown): { value: EntryInput } | { error: string } {
  const b = (body ?? {}) as Record<string, unknown>;
  const publisher = String(b.publisher ?? "").trim();
  const series = String(b.series ?? "").trim();
  const box = String(b.box ?? "").trim().toUpperCase();
  const issue = parseInteger(b.issue);
  const copies = b.copies === undefined || b.copies === null || b.copies === "" ? 1 : parseInteger(b.copies);

  if (!publisher) return { error: "Publisher is required." };
  if (publisher.length > MAX_TEXT_LENGTH) return { error: `Publisher must be at most ${MAX_TEXT_LENGTH} characters.` };
  if (!series) return { error: "Series is required." };
  if (series.length > MAX_TEXT_LENGTH) return { error: `Series must be at most ${MAX_TEXT_LENGTH} characters.` };
  if (issue === null || issue < INT_MIN || issue > INT_MAX) return { error: "Issue number must be a whole number." };
  if (!/^[A-Z0-9]$/.test(box)) return { error: "Box must be a single letter or digit." };
  if (copies === null || copies < 1 || copies > MAX_COPIES) {
    return { error: `Copies must be a whole number from 1 to ${MAX_COPIES}.` };
  }
  return { value: { publisher, series, issue, box, copies } };
}

/** Parses the `:seriesId/:issue` pair that identifies an entry; null if either isn't an integer. */
function parseEntryKey(req: Request): { seriesId: number; issue: number } | null {
  const seriesId = parseInteger(req.params.seriesId);
  const issue = parseInteger(req.params.issue);
  if (seriesId === null || issue === null) return null;
  return { seriesId, issue };
}

/**
 * Wraps an async handler so an InventoryError becomes its 4xx JSON response
 * and anything else reaches the app's error handler, instead of being an
 * unhandled rejection that leaves the request hanging (Express 4 doesn't
 * catch async errors on its own).
 */
export function handle(fn: (req: Request, res: Response) => Promise<void>) {
  return (req: Request, res: Response, next: NextFunction) => {
    fn(req, res).catch((err) => {
      if (err instanceof InventoryError) {
        res.status(err.status).json({ error: err.message });
        return;
      }
      next(err);
    });
  };
}

inventoryRouter.get(
  "/inventory",
  handle(async (_req, res) => {
    res.json(await listInventory());
  })
);

inventoryRouter.get(
  "/inventory/series",
  handle(async (_req, res) => {
    res.json(await listSeries());
  })
);

inventoryRouter.get(
  "/inventory/publishers",
  handle(async (_req, res) => {
    res.json(await listPublishers());
  })
);

inventoryRouter.get(
  "/inventory/:seriesId/:issue",
  handle(async (req, res) => {
    const key = parseEntryKey(req);
    const entry = key ? await getEntry(key.seriesId, key.issue) : null;
    if (!entry) {
      res.status(404).json({ error: "Not found" });
      return;
    }
    res.json(entry);
  })
);

// Adds `copies` copies of an issue — a brand-new entry, or more copies of an
// existing one (the list page's "+" button posts the entry back with copies: 1).
inventoryRouter.post(
  "/inventory",
  handle(async (req, res) => {
    const parsed = parseEntryInput(req.body);
    if ("error" in parsed) {
      res.status(400).json({ error: parsed.error });
      return;
    }
    res.status(201).json(await addCopies(parsed.value));
  })
);

inventoryRouter.patch(
  "/inventory/:seriesId/:issue",
  handle(async (req, res) => {
    const key = parseEntryKey(req);
    if (!key) {
      res.status(404).json({ error: "Not found" });
      return;
    }
    const parsed = parseEntryInput(req.body);
    if ("error" in parsed) {
      res.status(400).json({ error: parsed.error });
      return;
    }
    const entry = await updateEntry(key.seriesId, key.issue, parsed.value);
    if (!entry) {
      res.status(404).json({ error: "Not found" });
      return;
    }
    res.json(entry);
  })
);

// Removes a single copy. Responds with the updated entry, or `entry: null`
// once the last copy is gone (the entry itself no longer exists).
inventoryRouter.post(
  "/inventory/:seriesId/:issue/remove-copy",
  handle(async (req, res) => {
    const key = parseEntryKey(req);
    const result = key ? await removeCopy(key.seriesId, key.issue) : { found: false, entry: null };
    if (!result.found) {
      res.status(404).json({ error: "Not found" });
      return;
    }
    res.json({ entry: result.entry });
  })
);

inventoryRouter.delete(
  "/inventory/:seriesId/:issue",
  handle(async (req, res) => {
    const key = parseEntryKey(req);
    if (!key || !(await deleteEntry(key.seriesId, key.issue))) {
      res.status(404).json({ error: "Not found" });
      return;
    }
    res.status(204).end();
  })
);
