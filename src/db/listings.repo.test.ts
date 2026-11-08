import { test } from "node:test";
import assert from "node:assert/strict";
import { pool } from "./pool";
import { mockConnection } from "./fakeConnection.test";
import { InventoryError } from "./inventory.repo";
import { addItems, createListing, deleteListing, listListings, markSold, removeItem, updateListing, ListingInput } from "./listings.repo";

const LISTING_ROW = {
  id: 4,
  title: "X-Men #129",
  kind: "single",
  channel: "eBay",
  status: "listed",
  asking_price: "250.00",
  sold_price: null,
  fees: null,
  shipping_cost: null,
  listed_at: "2026-11-01",
  sold_at: null,
  notes: null,
  created_at: new Date("2026-11-01T00:00:00Z"),
  items: 1,
  missing: "0",
  est_low: "150.00",
  est_high: "500.00",
};

const input = (overrides: Partial<ListingInput> = {}): ListingInput => ({
  title: "X-Men #129",
  kind: "single",
  channel: "eBay",
  status: null,
  askingPrice: 250,
  listedAt: null,
  notes: null,
  ...overrides,
});

/** Answers getListing()'s two queries: the listing, then its items. */
const getListingRoutes = (row: Record<string, unknown> = LISTING_ROW): Array<[RegExp, () => unknown]> => [
  [/FROM listings l/, () => [[row]]],
  [/FROM listing_items li\s+LEFT JOIN books/, () => [[]]],
];

test("listListings coerces money and counts", async (t) => {
  t.mock.method(pool, "query", async () => [[LISTING_ROW]]);

  const [listing] = await listListings();

  assert.equal(listing.asking_price, 250);
  assert.equal(listing.sold_price, null);
  assert.equal(listing.missing, 0);
  assert.deepEqual([listing.est_low, listing.est_high], [150, 500]);
});

test("createListing defaults to draft and stamps listed_at only when created as listed", async (t) => {
  const queryMock = t.mock.method(pool, "query", async (sql: string) =>
    /INSERT INTO listings/.test(sql) ? [{ insertId: 4 }] : /FROM listings l/.test(sql) ? [[LISTING_ROW]] : [[]]
  );

  await createListing(input());
  await createListing(input({ status: "listed" }));

  const inserts = queryMock.mock.calls.filter((c) => /INSERT INTO listings/.test(c.arguments[0] as string));
  const [draft, listed] = inserts.map((c) => c.arguments[1] as unknown[]);
  assert.equal(draft[3], "draft");
  assert.equal(draft[5], null);
  assert.equal(listed[3], "listed");
  assert.match(String(listed[5]), /^\d{4}-\d{2}-\d{2}$/);
});

test("updateListing keeps the status when none is given", async (t) => {
  const mock = mockConnection(t, [
    [/SELECT status FROM listings/, () => [[{ status: "listed" }]]],
    [/UPDATE listings SET/, () => [{ affectedRows: 1 }]],
    ...getListingRoutes(),
  ]);

  await updateListing(4, input({ status: null, listedAt: "2026-11-01" }));

  assert.equal(mock.sqlOf(/UPDATE listings SET/)[0].params[3], "listed");
});

test("updateListing won't bring back a withdrawn listing whose copies are now listed elsewhere", async (t) => {
  const mock = mockConnection(t, [
    [/SELECT status FROM listings/, () => [[{ status: "withdrawn" }]]],
    [/SELECT COUNT\(\*\) AS n FROM listing_items/, () => [[{ n: 1 }]]],
  ]);

  await assert.rejects(updateListing(4, input({ status: "draft" })), /now in another listing/);
  assert.equal(mock.sqlOf(/UPDATE listings/).length, 0);
  assert.deepEqual(mock.lifecycle, ["begin", "rollback", "release"]);
});

test("updateListing on a sold listing leaves the status alone and corrects the sale figures", async (t) => {
  const mock = mockConnection(t, [
    [/SELECT status FROM listings/, () => [[{ status: "sold" }]]],
    [/UPDATE listings SET/, () => [{ affectedRows: 1 }]],
    ...getListingRoutes({ ...LISTING_ROW, status: "sold" }),
  ]);

  await updateListing(4, input({ status: "draft" }), { soldPrice: 300, fees: 40, shippingCost: 5, soldAt: "2026-11-05" });

  const updates = mock.sqlOf(/UPDATE listings SET/);
  assert.ok(updates.every((u) => !/status/.test(u.sql)));
  assert.deepEqual(updates[1].params, [300, 40, 5, "2026-11-05", 4]);
});

test("deleteListing refuses to delete a sale record", async (t) => {
  const mock = mockConnection(t, [[/SELECT status FROM listings/, () => [[{ status: "sold" }]]]]);

  await assert.rejects(deleteListing(4), InventoryError);
  assert.equal(mock.sqlOf(/DELETE/).length, 0);
});

test("addItems takes only copies that aren't already in an active listing", async (t) => {
  const mock = mockConnection(t, [
    [/SELECT status FROM listings/, () => [[{ status: "draft" }]]],
    [/FROM books b JOIN series s/, () => [[{ id: 11, box: "F", issue: 129, publisher: "Marvel", title: "X-Men" }, { id: 12, box: "F", issue: 129, publisher: "Marvel", title: "X-Men" }]]],
    [/INSERT INTO listing_items/, () => [{ affectedRows: 2 }]],
    ...getListingRoutes(),
  ]);

  await addItems(4, [{ seriesId: 7, issue: 129, copies: 2 }]);

  const select = mock.sqlOf(/FROM books b JOIN series s/)[0];
  assert.match(select.sql, /b\.id NOT IN \([\s\S]*status IN \('draft', 'listed'\)/);
  assert.deepEqual(select.params, [7, 129, 2]);
  assert.deepEqual(mock.sqlOf(/INSERT INTO listing_items/)[0].params, [
    [
      [4, 11, "Marvel", "X-Men", 129, "F"],
      [4, 12, "Marvel", "X-Men", 129, "F"],
    ],
  ]);
});

test("addItems refuses to over-allocate an issue's copies", async (t) => {
  const mock = mockConnection(t, [
    [/SELECT status FROM listings/, () => [[{ status: "listed" }]]],
    [/FROM books b JOIN series s/, () => [[{ id: 11, box: "F", issue: 129, publisher: "Marvel", title: "X-Men" }]]],
    [/FROM books b\s+JOIN series s ON s\.id = b\.series_fk WHERE/, () => [[{ series_id: 7, publisher: "Marvel", series: "X-Men", issue: 129, box: "F", copies: 3 }]]],
  ]);

  await assert.rejects(addItems(4, [{ seriesId: 7, issue: 129, copies: 3 }]), /Only 1 copy of X-Men #129 isn't already in a listing/);
  assert.equal(mock.sqlOf(/INSERT/).length, 0);
  assert.deepEqual(mock.lifecycle, ["begin", "rollback", "release"]);
});

test("addItems won't add to a sold or withdrawn listing", async (t) => {
  mockConnection(t, [[/SELECT status FROM listings/, () => [[{ status: "sold" }]]]]);
  await assert.rejects(addItems(4, [{ seriesId: 7, issue: 1, copies: 1 }]), /this one is sold/);
});

test("removeItem won't change a sold listing", async (t) => {
  mockConnection(t, [[/SELECT status FROM listings/, () => [[{ status: "sold" }]]]]);
  await assert.rejects(removeItem(4, 9), /sold listing/);
});

test("markSold snapshots the items, deletes their books, and cleans up emptied issues and series", async (t) => {
  const mock = mockConnection(t, [
    [/SELECT status FROM listings/, () => [[{ status: "listed" }]]],
    [/UPDATE listing_items li/, () => [{ affectedRows: 3 }]],
    [/SELECT b\.id, b\.series_fk, b\.issue FROM listing_items/, () => [[
      { id: 11, series_fk: 7, issue: 129 },
      { id: 12, series_fk: 7, issue: 129 },
      { id: 20, series_fk: 8, issue: 1 },
    ]]],
    [/DELETE FROM books WHERE id IN/, () => [{ affectedRows: 3 }]],
    [/DELETE FROM issue_sale_info/, () => [{ affectedRows: 1 }]],
    [/DELETE FROM series/, () => [{ affectedRows: 0 }]],
    [/UPDATE listings SET status = 'sold'/, () => [{ affectedRows: 1 }]],
    ...getListingRoutes({ ...LISTING_ROW, status: "sold" }),
  ]);

  const listing = await markSold(4, { soldPrice: 300, fees: 40, shippingCost: null, soldAt: "2026-11-05" });

  assert.match(mock.sqlOf(/UPDATE listing_items li/)[0].sql, /SET li\.publisher = s\.publisher[\s\S]*li\.est_high = i\.est_high/);
  assert.deepEqual(mock.sqlOf(/DELETE FROM books/)[0].params, [[11, 12, 20]]);
  assert.deepEqual(
    mock.sqlOf(/DELETE FROM issue_sale_info/).map((c) => c.params.slice(0, 2)),
    [[7, 129], [8, 1]]
  );
  assert.deepEqual(mock.sqlOf(/DELETE FROM series/).map((c) => c.params[0]), [7, 8]);
  assert.deepEqual(mock.sqlOf(/UPDATE listings SET status = 'sold'/)[0].params, [300, 40, null, "2026-11-05", 4]);
  assert.equal(listing?.status, "sold");
  assert.deepEqual(mock.lifecycle, ["begin", "commit", "release"]);
});

test("markSold refuses a listing that's already sold or has nothing left to sell", async (t) => {
  mockConnection(t, [[/SELECT status FROM listings/, () => [[{ status: "sold" }]]]]);
  await assert.rejects(markSold(4, { soldPrice: 1, fees: null, shippingCost: null, soldAt: "2026-11-05" }), /already sold/);

  const mock = mockConnection(t, [
    [/SELECT status FROM listings/, () => [[{ status: "draft" }]]],
    [/UPDATE listing_items li/, () => [{ affectedRows: 0 }]],
    [/SELECT b\.id, b\.series_fk, b\.issue/, () => [[]]],
  ]);
  await assert.rejects(markSold(4, { soldPrice: 1, fees: null, shippingCost: null, soldAt: "2026-11-05" }), /no comics/);
  assert.equal(mock.sqlOf(/DELETE/).length, 0);
});

test("markSold returns null for a listing that doesn't exist", async (t) => {
  mockConnection(t, [[/SELECT status FROM listings/, () => [[]]]]);
  assert.equal(await markSold(99, { soldPrice: 1, fees: null, shippingCost: null, soldAt: "2026-11-05" }), null);
});
