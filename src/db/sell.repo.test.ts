import { test } from "node:test";
import assert from "node:assert/strict";
import { pool } from "./pool";
import { listSellEntries, setSaleInfo, setTierBulk } from "./sell.repo";

const SELL_ROW = {
  series_id: 7,
  publisher: "Marvel",
  series: "X-Men",
  issue: 129,
  box: "F",
  copies: "3",
  listed: "1",
  listing_ids: "4",
  tier: "key",
  est_low: "150.00",
  est_high: "500.00",
  note: "1st Kitty Pryde",
};

test("listSellEntries coerces counts and money, and splits listing ids", async (t) => {
  const queryMock = t.mock.method(pool, "query", async () => [[SELL_ROW, { ...SELL_ROW, issue: 130, listed: "0", listing_ids: null, tier: null, est_low: null, est_high: null, note: null }]]);

  const [first, second] = await listSellEntries();

  const [sql] = queryMock.mock.calls[0].arguments as unknown as [string];
  assert.match(sql, /LEFT JOIN issue_sale_info/);
  assert.match(sql, /status IN \('draft', 'listed'\)/);
  assert.deepEqual(first, {
    series_id: 7,
    publisher: "Marvel",
    series: "X-Men",
    issue: 129,
    box: "F",
    copies: 3,
    listed: 1,
    listing_ids: [4],
    tier: "key",
    est_low: 150,
    est_high: 500,
    note: "1st Kitty Pryde",
  });
  assert.deepEqual([second.listed, second.listing_ids, second.tier, second.est_low], [0, [], null, null]);
});

test("setSaleInfo returns null for an issue that isn't in the inventory, without writing", async (t) => {
  const queryMock = t.mock.method(pool, "query", async () => [[]]);

  assert.equal(await setSaleInfo(7, 999, { tier: "key", estLow: 1, estHigh: 2, note: null }), null);
  assert.equal(queryMock.mock.callCount(), 1);
});

test("setSaleInfo upserts every field", async (t) => {
  const queryMock = t.mock.method(pool, "query", async (sql: string) =>
    /INSERT INTO issue_sale_info/.test(sql) ? [{ affectedRows: 1 }] : [[SELL_ROW]]
  );

  const entry = await setSaleInfo(7, 129, { tier: "run", estLow: 2, estHigh: 5, note: "lot" });

  const insert = queryMock.mock.calls.find((c) => /INSERT INTO issue_sale_info/.test(c.arguments[0] as string))!;
  assert.match(insert.arguments[0] as string, /ON DUPLICATE KEY UPDATE/);
  assert.deepEqual(insert.arguments[1], [7, 129, "run", 2, 5, "lot", "run", 2, 5, "lot"]);
  assert.equal(entry?.issue, 129);
});

test("setTierBulk only touches issues that have copies, and reports how many", async (t) => {
  const queryMock = t.mock.method(pool, "query", async (sql: string) =>
    /^INSERT/.test(sql.trim()) ? [{ affectedRows: 3 }] : [[{ n: 2 }]]
  );

  const updated = await setTierBulk(
    [
      { seriesId: 7, issue: 1 },
      { seriesId: 8, issue: 2 },
    ],
    "bulk"
  );

  const [sql, params] = queryMock.mock.calls[0].arguments as unknown as [string, unknown[]];
  assert.match(sql, /SELECT DISTINCT series_fk, issue, \? FROM books WHERE \(series_fk, issue\) IN \(\?\)/);
  assert.deepEqual(params, ["bulk", [[7, 1], [8, 2]], "bulk"]);
  assert.equal(updated, 2);
});

test("setTierBulk with nothing to do doesn't query", async (t) => {
  const queryMock = t.mock.method(pool, "query", async () => [[]]);
  assert.equal(await setTierBulk([], "key"), 0);
  assert.equal(queryMock.mock.callCount(), 0);
});
