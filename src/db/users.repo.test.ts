import { test } from "node:test";
import assert from "node:assert/strict";
import { pool } from "./pool";
import {
  getUserByUsername,
  getUserById,
  countUsers,
  listUsers,
  createUser,
  updateUserAdmin,
  deleteUser,
  recordLogin,
} from "./users.repo";

function mockQuery(t: any, result: unknown) {
  return t.mock.method(pool, "query", async () => result);
}

test("getUserByUsername looks up a user by username", async (t) => {
  const row = { id: 1, username: "alice" };
  const queryMock = mockQuery(t, [[row]]);

  const result = await getUserByUsername("alice");

  const [sql, params] = queryMock.mock.calls[0].arguments;
  assert.match(sql, /WHERE username = \?/);
  assert.deepEqual(params, ["alice"]);
  assert.deepEqual(result, row);
});

test("getUserById returns null when there's no match", async (t) => {
  mockQuery(t, [[]]);
  assert.equal(await getUserById(999), null);
});

test("countUsers returns the row count as a number", async (t) => {
  mockQuery(t, [[{ count: 3 }]]);
  assert.equal(await countUsers(), 3);
});

test("listUsers returns every user, sorted by username", async (t) => {
  const rows = [{ id: 1, username: "alice" }, { id: 2, username: "bob" }];
  const queryMock = mockQuery(t, [rows]);

  const result = await listUsers();

  const [sql] = queryMock.mock.calls[0].arguments;
  assert.match(sql, /SELECT \* FROM users ORDER BY username ASC/);
  assert.deepEqual(result, rows);
});

test("createUser inserts the username and pre-hashed password, defaulting isAdmin to false, then reads the row back", async (t) => {
  const row = { id: 2, username: "bob", password_hash: "hashed", is_admin: false };
  const calls: Array<{ sql: string; params: unknown[] }> = [];
  t.mock.method(pool, "query", async (sql: string, params: unknown[]) => {
    calls.push({ sql, params });
    return /INSERT/.test(sql) ? [{ insertId: 2 }] : [[row]];
  });

  const result = await createUser("bob", "hashed");

  assert.match(calls[0].sql, /INSERT INTO users \(username, password_hash, is_admin\)/);
  assert.deepEqual(calls[0].params, ["bob", "hashed", false]);
  assert.deepEqual(calls[1].params, [2]);
  assert.deepEqual(result, row);
});

test("createUser can create an admin account directly", async (t) => {
  const queryMock = t.mock.method(pool, "query", async (sql: string) =>
    /INSERT/.test(sql) ? [{ insertId: 1 }] : [[{ id: 1 }]]
  );

  await createUser("alice", "hashed", true);

  const [, params] = queryMock.mock.calls[0].arguments;
  assert.deepEqual(params, ["alice", "hashed", true]);
});

test("updateUserAdmin sets the is_admin flag for the given user and returns the updated row", async (t) => {
  const row = { id: 2, username: "bob", is_admin: true };
  const calls: Array<{ sql: string; params: unknown[] }> = [];
  t.mock.method(pool, "query", async (sql: string, params: unknown[]) => {
    calls.push({ sql, params });
    return /UPDATE/.test(sql) ? [{ affectedRows: 1 }] : [[row]];
  });

  const result = await updateUserAdmin(2, true);

  assert.match(calls[0].sql, /UPDATE users SET is_admin = \? WHERE id = \?/);
  assert.deepEqual(calls[0].params, [true, 2]);
  assert.deepEqual(result, row);
});

test("updateUserAdmin returns null when there's no matching user", async (t) => {
  mockQuery(t, [{ affectedRows: 0 }]);
  assert.equal(await updateUserAdmin(999, true), null);
});

test("deleteUser removes the row by id", async (t) => {
  const queryMock = mockQuery(t, [{ affectedRows: 1 }]);

  await deleteUser(2);

  const [sql, params] = queryMock.mock.calls[0].arguments;
  assert.match(sql, /DELETE FROM users WHERE id = \?/);
  assert.deepEqual(params, [2]);
});

test("recordLogin stamps last_login_at with the current time", async (t) => {
  const queryMock = mockQuery(t, [{ affectedRows: 1 }]);

  await recordLogin(2);

  const [sql, params] = queryMock.mock.calls[0].arguments;
  assert.match(sql, /UPDATE users SET last_login_at = NOW\(\) WHERE id = \?/);
  assert.deepEqual(params, [2]);
});
