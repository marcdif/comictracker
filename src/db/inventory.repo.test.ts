import { test } from "node:test";
import assert from "node:assert/strict";
import { pool } from "./pool";
import { mockConnection } from "./fakeConnection.test";
import {
  listInventory,
  getEntry,
  listPublishers,
  addCopies,
  removeCopy,
  deleteEntry,
  updateEntry,
  InventoryError,
  EntryInput,
} from "./inventory.repo";

const ENTRY_ROW = { series_id: 7, publisher: "Marvel", series: "X-Men", issue: 1, box: "A", copies: 2 };

const input = (overrides: Partial<EntryInput> = {}): EntryInput => ({
  publisher: "Marvel",
  series: "X-Men",
  issue: 1,
  box: "A",
  copies: 1,
  ...overrides,
});

test("listInventory groups copies per series+issue and sorts by publisher, series, issue", async (t) => {
  const queryMock = t.mock.method(pool, "query", async () => [[{ ...ENTRY_ROW, copies: "2" }]]);

  const result = await listInventory();

  const [sql] = queryMock.mock.calls[0].arguments as unknown as [string];
  assert.match(sql, /COUNT\(\*\) AS copies/);
  assert.match(sql, /GROUP BY s\.id, s\.publisher, s\.title, b\.issue/);
  assert.match(sql, /ORDER BY s\.publisher ASC, s\.title ASC, b\.issue ASC/);
  assert.deepEqual(result, [ENTRY_ROW]); // copies coerced to a number
});

test("getEntry returns null when the series has no copies of that issue", async (t) => {
  t.mock.method(pool, "query", async () => [[]]);
  assert.equal(await getEntry(7, 99), null);
});

test("listPublishers returns plain strings", async (t) => {
  t.mock.method(pool, "query", async () => [[{ publisher: "DC" }, { publisher: "Marvel" }]]);
  assert.deepEqual(await listPublishers(), ["DC", "Marvel"]);
});

test("addCopies creates a missing series, then inserts one books row per copy", async (t) => {
  const mock = mockConnection(t, [
    [/SELECT id, title, publisher FROM series WHERE title = \?/, () => [[]]],
    [/INSERT INTO series/, () => [{ insertId: 7 }]],
    [/SELECT MIN\(box\) AS box, COUNT\(\*\) AS copies FROM books/, () => [[{ box: null, copies: 0 }]]],
    [/INSERT INTO books/, () => [{ affectedRows: 3 }]],
    [/FROM books b/, () => [[{ ...ENTRY_ROW, copies: 3 }]]],
  ]);

  const entry = await addCopies(input({ copies: 3 }));

  assert.deepEqual(mock.sqlOf(/INSERT INTO series/)[0].params, ["X-Men", "Marvel"]);
  assert.deepEqual(mock.sqlOf(/INSERT INTO books/)[0].params, [
    [
      [7, 1, "A"],
      [7, 1, "A"],
      [7, 1, "A"],
    ],
  ]);
  assert.equal(entry.copies, 3);
  assert.deepEqual(mock.lifecycle, ["begin", "commit", "release"]);
});

test("addCopies reuses an existing series whose publisher differs only by case", async (t) => {
  const mock = mockConnection(t, [
    [/FROM series WHERE title = \?/, () => [[{ id: 7, title: "X-Men", publisher: "Marvel" }]]],
    [/SELECT MIN\(box\)/, () => [[{ box: "A", copies: 1 }]]],
    [/INSERT INTO books/, () => [{ affectedRows: 1 }]],
    [/FROM books b/, () => [[ENTRY_ROW]]],
  ]);

  await addCopies(input({ publisher: "marvel" }));

  assert.equal(mock.sqlOf(/INSERT INTO series|UPDATE series/).length, 0);
});

test("addCopies refuses a series title that's filed under a different publisher", async (t) => {
  const mock = mockConnection(t, [[/FROM series WHERE title = \?/, () => [[{ id: 7, title: "X-Men", publisher: "Marvel" }]]]]);

  await assert.rejects(addCopies(input({ publisher: "DC" })), (err: unknown) => {
    assert.ok(err instanceof InventoryError);
    assert.match((err as Error).message, /already filed under publisher "Marvel"/);
    return true;
  });
  assert.deepEqual(mock.lifecycle, ["begin", "rollback", "release"]);
});

test("addCopies refuses to put an issue in a second box", async (t) => {
  const mock = mockConnection(t, [
    [/FROM series WHERE title = \?/, () => [[{ id: 7, title: "X-Men", publisher: "Marvel" }]]],
    [/SELECT MIN\(box\)/, () => [[{ box: "C", copies: 2 }]]],
  ]);

  await assert.rejects(addCopies(input({ box: "A" })), /already in Box C/);
  assert.equal(mock.sqlOf(/INSERT INTO books/).length, 0);
  assert.deepEqual(mock.lifecycle, ["begin", "rollback", "release"]);
});

test("removeCopy deletes a single row and cleans up the series if it's now empty", async (t) => {
  const mock = mockConnection(t, [
    [/DELETE FROM books WHERE series_fk = \? AND issue = \?[\s\S]*LIMIT 1/, () => [{ affectedRows: 1 }]],
    [/DELETE FROM issue_sale_info/, () => [{ affectedRows: 1 }]],
    [/DELETE FROM series WHERE id = \? AND NOT EXISTS/, () => [{ affectedRows: 1 }]],
    [/FROM books b/, () => [[]]],
  ]);

  const result = await removeCopy(7, 1);

  assert.deepEqual(result, { found: true, entry: null });
  assert.deepEqual(mock.sqlOf(/DELETE FROM issue_sale_info/)[0].params, [7, 1, 7, 1]);
  assert.deepEqual(mock.sqlOf(/DELETE FROM series/)[0].params, [7, 7]);
});

test("removeCopy takes a copy that isn't in an active listing first", async (t) => {
  const mock = mockConnection(t, [
    [/DELETE FROM books/, () => [{ affectedRows: 1 }]],
    [/DELETE FROM issue_sale_info/, () => [{ affectedRows: 0 }]],
    [/DELETE FROM series/, () => [{ affectedRows: 0 }]],
    [/FROM books b/, () => [[ENTRY_ROW]]],
  ]);

  await removeCopy(7, 1);

  assert.match(mock.sqlOf(/DELETE FROM books/)[0].sql, /ORDER BY id IN \([\s\S]*status IN \('draft', 'listed'\)[\s\S]*\) ASC LIMIT 1/);
});

test("removeCopy reports not-found without touching the series", async (t) => {
  const mock = mockConnection(t, [[/DELETE FROM books/, () => [{ affectedRows: 0 }]]]);

  assert.deepEqual(await removeCopy(7, 1), { found: false, entry: null });
  assert.equal(mock.sqlOf(/DELETE FROM series/).length, 0);
});

test("deleteEntry removes every copy of the issue", async (t) => {
  const mock = mockConnection(t, [
    [/DELETE FROM books WHERE series_fk = \? AND issue = \?$/, () => [{ affectedRows: 4 }]],
    [/DELETE FROM issue_sale_info/, () => [{ affectedRows: 1 }]],
    [/DELETE FROM series/, () => [{ affectedRows: 0 }]],
  ]);

  assert.equal(await deleteEntry(7, 1), true);
  assert.deepEqual(mock.sqlOf(/DELETE FROM books/)[0].params, [7, 1]);
});

test("updateEntry returns null for an entry that doesn't exist", async (t) => {
  mockConnection(t, [[/SELECT MIN\(box\)/, () => [[{ box: null, copies: 0 }]]]]);
  assert.equal(await updateEntry(7, 1, input()), null);
});

test("updateEntry changes the box and adds copies to reach the requested count", async (t) => {
  const mock = mockConnection(t, [
    [/SELECT MIN\(box\)/, () => [[{ box: "A", copies: 2 }]]],
    [/FROM series WHERE title = \?/, () => [[{ id: 7, title: "X-Men", publisher: "Marvel" }]]],
    [/UPDATE books SET/, () => [{ affectedRows: 2 }]],
    [/INSERT INTO books/, () => [{ affectedRows: 3 }]],
    [/FROM books b/, () => [[{ ...ENTRY_ROW, box: "B", copies: 5 }]]],
  ]);

  const entry = await updateEntry(7, 1, input({ box: "B", copies: 5 }));

  assert.deepEqual(mock.sqlOf(/UPDATE books SET/)[0].params, [7, 1, "B", 7, 1]);
  assert.equal(mock.sqlOf(/INSERT INTO books/)[0].params[0].length, 3);
  assert.equal(mock.sqlOf(/UPDATE series/).length, 0);
  assert.equal(entry?.copies, 5);
});

test("updateEntry trims surplus copies with a LIMITed delete", async (t) => {
  const mock = mockConnection(t, [
    [/SELECT MIN\(box\)/, () => [[{ box: "A", copies: 4 }]]],
    [/FROM series WHERE title = \?/, () => [[{ id: 7, title: "X-Men", publisher: "Marvel" }]]],
    [/UPDATE books SET/, () => [{ affectedRows: 4 }]],
    [/DELETE FROM books WHERE series_fk = \? AND issue = \?[\s\S]*LIMIT \?/, () => [{ affectedRows: 3 }]],
    [/FROM books b/, () => [[{ ...ENTRY_ROW, copies: 1 }]]],
  ]);

  await updateEntry(7, 1, input({ copies: 1 }));

  assert.deepEqual(mock.sqlOf(/DELETE FROM books/)[0].params, [7, 1, 3]);
  assert.match(mock.sqlOf(/DELETE FROM books/)[0].sql, /ORDER BY id IN/);
  assert.equal(mock.sqlOf(/issue_sale_info/).length, 0); // not a move
});

test("updateEntry corrects the publisher (and title casing) of the entry's own series", async (t) => {
  const mock = mockConnection(t, [
    [/SELECT MIN\(box\)/, () => [[{ box: "A", copies: 1 }]]],
    [/FROM series WHERE title = \?/, () => [[{ id: 7, title: "x-men", publisher: "Marvle" }]]],
    [/UPDATE series SET title = \?, publisher = \? WHERE id = \?/, () => [{ affectedRows: 1 }]],
    [/UPDATE books SET/, () => [{ affectedRows: 1 }]],
    [/FROM books b/, () => [[ENTRY_ROW]]],
  ]);

  await updateEntry(7, 1, input({ series: "X-Men", publisher: "Marvel" }));

  assert.deepEqual(mock.sqlOf(/UPDATE series/)[0].params, ["X-Men", "Marvel", 7]);
});

test("updateEntry moves an issue to a new series and cleans up the old one", async (t) => {
  const mock = mockConnection(t, [
    [/SELECT MIN\(box\)/, (_sql, params) => [[params[0] === 7 ? { box: "A", copies: 1 } : { box: null, copies: 0 }]]],
    [/FROM series WHERE title = \?/, () => [[]]],
    [/INSERT INTO series/, () => [{ insertId: 9 }]],
    [/UPDATE books SET/, () => [{ affectedRows: 1 }]],
    [/issue_sale_info/, () => [{ affectedRows: 1 }]],
    [/DELETE FROM series/, () => [{ affectedRows: 1 }]],
    [/FROM books b/, () => [[{ ...ENTRY_ROW, series_id: 9, series: "Uncanny X-Men" }]]],
  ]);

  const entry = await updateEntry(7, 1, input({ series: "Uncanny X-Men" }));

  assert.deepEqual(mock.sqlOf(/UPDATE books SET/)[0].params, [9, 1, "A", 7, 1]);
  assert.deepEqual(mock.sqlOf(/DELETE FROM issue_sale_info/)[0].params, [9, 1]);
  assert.deepEqual(mock.sqlOf(/UPDATE issue_sale_info/)[0].params, [9, 1, 7, 1]);
  assert.deepEqual(mock.sqlOf(/DELETE FROM series/)[0].params, [7, 7]);
  assert.equal(entry?.series_id, 9);
});

test("updateEntry refuses to move onto an issue that's already in the inventory", async (t) => {
  const mock = mockConnection(t, [
    [/SELECT MIN\(box\)/, (_sql, params) => [[params[1] === 1 ? { box: "A", copies: 1 } : { box: "D", copies: 2 }]]],
    [/FROM series WHERE title = \?/, () => [[{ id: 7, title: "X-Men", publisher: "Marvel" }]]],
  ]);

  await assert.rejects(updateEntry(7, 1, input({ issue: 2 })), /X-Men #2 is already in the inventory \(Box D\)/);
  assert.equal(mock.sqlOf(/UPDATE books/).length, 0);
  assert.deepEqual(mock.lifecycle, ["begin", "rollback", "release"]);
});
