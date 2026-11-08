import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import type { Server } from "node:http";
import { pool } from "../../db/pool";
import { sellingRouter, parseSaleInfoInput, parseListingInput, parseSaleInput, parseItemsInput, parseBulkTierInput } from "./selling";

let server: Server;
let baseUrl: string;

before(async () => {
  const app = express();
  app.use(express.json());
  app.use("/api", sellingRouter);
  app.use((_err: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
    res.status(500).json({ error: "boom" });
  });
  server = app.listen(0);
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  baseUrl = `http://127.0.0.1:${port}/api`;
});

after(() => {
  server.close();
});

function send(path: string, method: string, body?: unknown) {
  return fetch(`${baseUrl}${path}`, {
    method,
    headers: { "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

function noDatabase(t: any) {
  const fail = async () => {
    throw new Error("this test must not touch the database");
  };
  t.mock.method(pool, "query", fail);
  t.mock.method(pool, "getConnection", fail);
}

test("parseSaleInfoInput accepts blanks as null and dollar strings as amounts", () => {
  assert.deepEqual(parseSaleInfoInput({ tier: "", estLow: "", estHigh: "$1,250.505", note: "  " }), {
    value: { tier: null, estLow: null, estHigh: 1250.51, note: null },
  });
  assert.deepEqual(parseSaleInfoInput({ tier: "key", estLow: 50, estHigh: "150", note: " 1st Carnage " }), {
    value: { tier: "key", estLow: 50, estHigh: 150, note: "1st Carnage" },
  });
});

test("parseSaleInfoInput rejects each kind of bad field", () => {
  const bad: Array<[Record<string, unknown>, RegExp]> = [
    [{ tier: "rare" }, /Tier must be/],
    [{ estLow: "-1" }, /low estimate must be/],
    [{ estHigh: "lots" }, /high estimate must be/],
    [{ estLow: 10, estHigh: 5 }, /can't be more than/],
    [{ note: "x".repeat(256) }, /Note must be at most 255/],
  ];
  for (const [body, message] of bad) {
    const result = parseSaleInfoInput(body);
    assert.ok("error" in result, `expected an error for ${JSON.stringify(body)}`);
    assert.match(result.error, message);
  }
});

test("parseListingInput defaults kind to single, keeps a missing status as null, and refuses 'sold'", () => {
  assert.deepEqual(parseListingInput({ title: " Daredevil run ", channel: "", askingPrice: "120", listedAt: "" }), {
    value: { title: "Daredevil run", kind: "single", channel: null, status: null, askingPrice: 120, listedAt: null, notes: null },
  });
  const bad: Array<[Record<string, unknown>, RegExp]> = [
    [{ title: "" }, /Title is required/],
    [{ title: "x".repeat(129) }, /at most 128/],
    [{ title: "a", kind: "box" }, /Kind must be/],
    [{ title: "a", status: "sold" }, /Mark sold/],
    [{ title: "a", status: "gone" }, /Status must be/],
    [{ title: "a", listedAt: "2026-02-30" }, /must be a date/],
    [{ title: "a", channel: "x".repeat(33) }, /at most 32/],
  ];
  for (const [body, message] of bad) {
    const result = parseListingInput(body);
    assert.ok("error" in result, `expected an error for ${JSON.stringify(body)}`);
    assert.match(result.error, message);
  }
});

test("parseSaleInput requires a price and defaults the date to today", () => {
  const ok = parseSaleInput({ soldPrice: "300", fees: "39.90" });
  assert.ok("value" in ok);
  assert.deepEqual({ ...ok.value, soldAt: "" }, { soldPrice: 300, fees: 39.9, shippingCost: null, soldAt: "" });
  assert.match(ok.value.soldAt, /^\d{4}-\d{2}-\d{2}$/);
  assert.deepEqual(parseSaleInput({ soldPrice: "" }), { error: "Sold price is required." });
});

test("parseItemsInput and parseBulkTierInput validate their entry lists", () => {
  assert.deepEqual(parseItemsInput({ entries: [{ seriesId: "7", issue: 1 }] }), { value: [{ seriesId: 7, issue: 1, copies: 1 }] });
  assert.match((parseItemsInput({ entries: [] }) as { error: string }).error, /at least one/);
  assert.match((parseItemsInput({ entries: [{ seriesId: 7, issue: 1, copies: 0 }] }) as { error: string }).error, /Copies must be/);
  assert.match((parseItemsInput({ entries: [{ seriesId: "x", issue: 1 }] }) as { error: string }).error, /seriesId/);
  assert.deepEqual(parseBulkTierInput({ tier: "", entries: [{ seriesId: 7, issue: 1 }] }), {
    value: { tier: null, entries: [{ seriesId: 7, issue: 1 }] },
  });
  assert.match((parseBulkTierInput({ tier: "gold", entries: [{ seriesId: 7, issue: 1 }] }) as { error: string }).error, /Tier/);
});

test("PUT /sell/:seriesId/:issue rejects invalid input without touching the database", async (t) => {
  noDatabase(t);
  const res = await send("/sell/7/1", "PUT", { tier: "gold" });
  assert.equal(res.status, 400);
});

test("PUT /sell/:seriesId/:issue 404s for an issue that isn't in the inventory", async (t) => {
  t.mock.method(pool, "query", async () => [[]]);
  const res = await send("/sell/7/1", "PUT", { tier: "key" });
  assert.equal(res.status, 404);
});

test("GET /listings/pick-list isn't mistaken for a listing id", async (t) => {
  t.mock.method(pool, "query", async () => [[]]);
  const res = await fetch(`${baseUrl}/listings/pick-list`);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), []);
});

test("POST /listings rejects invalid input without touching the database", async (t) => {
  noDatabase(t);
  const res = await send("/listings", "POST", { title: "" });
  assert.equal(res.status, 400);
});

test("POST /listings/:id/sell rejects a missing price without touching the database", async (t) => {
  noDatabase(t);
  const res = await send("/listings/4/sell", "POST", { fees: 5 });
  assert.equal(res.status, 400);
});

test("POST /listings/:id/items turns an over-allocation into a 409", async (t) => {
  t.mock.method(pool, "getConnection", async () => ({
    query: async (sql: string) => {
      if (/SELECT status FROM listings/.test(sql)) return [[{ status: "draft" }]];
      if (/b\.id NOT IN/.test(sql)) return [[]];
      if (/GROUP BY s\.id/.test(sql)) return [[{ series_id: 7, publisher: "Marvel", series: "X-Men", issue: 1, box: "A", copies: 1 }]];
      throw new Error(`unexpected query: ${sql}`);
    },
    beginTransaction: async () => {},
    commit: async () => {},
    rollback: async () => {},
    release: () => {},
  }));

  const res = await send("/listings/4/items", "POST", { entries: [{ seriesId: 7, issue: 1 }] });

  assert.equal(res.status, 409);
  assert.match(((await res.json()) as { error: string }).error, /Every copy of X-Men #1 is already in a listing/);
});

test("non-numeric listing ids 404 without touching the database", async (t) => {
  noDatabase(t);
  for (const [path, method] of [
    ["/listings/abc", "GET"],
    ["/listings/abc", "DELETE"],
    ["/listings/4/items/x", "DELETE"],
  ]) {
    const res = await send(path, method);
    assert.equal(res.status, 404, `${method} ${path}`);
  }
});
