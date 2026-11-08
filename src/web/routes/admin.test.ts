import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import type { Server } from "node:http";
import { pool } from "../../db/pool";
import { adminRouter } from "./admin";

let server: Server;
let baseUrl: string;

before(async () => {
  const app = express();
  app.use(express.json());
  // Stand in for requireApiAuth + requireAdminApiAuth (mounted at the app
  // level in server.ts, not here) — these route tests exercise the router
  // in isolation as an already-authenticated admin request for user 1.
  app.use((req, _res, next) => {
    req.userId = 1;
    next();
  });
  app.use("/api/admin", adminRouter);
  server = app.listen(0);
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  baseUrl = `http://127.0.0.1:${port}/api/admin`;
});

after(() => {
  server.close();
});

function postJson(path: string, body: unknown, method = "POST") {
  return fetch(`${baseUrl}${path}`, {
    method,
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(body),
  });
}

function noDatabase(t: any) {
  t.mock.method(pool, "query", async () => {
    throw new Error("this test must not touch the database");
  });
}

test("GET /users returns every user", async (t) => {
  const rows = [{ id: 1, username: "alice", is_admin: true, last_login_at: null, created_at: new Date() }];
  t.mock.method(pool, "query", async () => [rows]);

  const res = await fetch(`${baseUrl}/users`);

  assert.equal(res.status, 200);
  const body = (await res.json()) as Array<{ id: number; username: string; isAdmin: boolean }>;
  assert.equal(body[0].username, "alice");
  assert.equal(body[0].isAdmin, true);
});

test("POST /users rejects a blank username without touching the database", async (t) => {
  noDatabase(t);

  const res = await postJson("/users", { username: "   " });

  assert.equal(res.status, 400);
  assert.deepEqual(await res.json(), { error: "username is required" });
});

test("POST /users rejects a username longer than the column allows, without touching the database", async (t) => {
  noDatabase(t);

  const res = await postJson("/users", { username: "x".repeat(65) });

  assert.equal(res.status, 400);
});

test("POST /users rejects a username that's already taken", async (t) => {
  t.mock.method(pool, "query", async () => [[{ id: 2, username: "bob" }]]);

  const res = await postJson("/users", { username: "bob" });

  assert.equal(res.status, 400);
  assert.deepEqual(await res.json(), { error: 'A user named "bob" already exists.' });
});

test("POST /users creates a non-admin account and returns the generated password once", async (t) => {
  t.mock.method(pool, "query", async (sql: string, params: unknown[]) => {
    if (/SELECT \* FROM users WHERE username = \?/.test(sql)) return [[]];
    if (/INSERT INTO users/.test(sql)) {
      assert.equal(params[2], false); // isAdmin defaults false for admin-created accounts
      return [{ insertId: 3 }];
    }
    if (/SELECT \* FROM users WHERE id = \?/.test(sql)) {
      return [[{ id: 3, username: "carol", is_admin: false, last_login_at: null, created_at: new Date() }]];
    }
    throw new Error(`unexpected query: ${sql}`);
  });

  const res = await postJson("/users", { username: "carol" });

  assert.equal(res.status, 201);
  const body = (await res.json()) as { username: string; isAdmin: boolean; password: string };
  assert.equal(body.username, "carol");
  assert.equal(body.isAdmin, false);
  assert.equal(typeof body.password, "string");
  assert.ok(body.password.length > 0);
});

test("PATCH /users/:id rejects a non-boolean isAdmin", async (t) => {
  noDatabase(t);

  const res = await postJson("/users/2", { isAdmin: "yes" }, "PATCH");

  assert.equal(res.status, 400);
  assert.deepEqual(await res.json(), { error: "isAdmin must be a boolean" });
});

test("PATCH /users/:id rejects changing your own admin access, without touching the database", async (t) => {
  noDatabase(t);

  const res = await postJson("/users/1", { isAdmin: false }, "PATCH");

  assert.equal(res.status, 400);
  assert.deepEqual(await res.json(), { error: "You can't change your own admin access." });
});

test("PATCH /users/:id updates another user's admin flag", async (t) => {
  t.mock.method(pool, "query", async (sql: string, params: unknown[]) => {
    if (/UPDATE users SET is_admin = \? WHERE id = \?/.test(sql)) {
      assert.deepEqual(params, [true, 2]);
      return [{ affectedRows: 1 }];
    }
    return [[{ id: 2, username: "bob", is_admin: true, last_login_at: null, created_at: new Date() }]];
  });

  const res = await postJson("/users/2", { isAdmin: true }, "PATCH");

  assert.equal(res.status, 200);
  const body = (await res.json()) as { isAdmin: boolean };
  assert.equal(body.isAdmin, true);
});

test("PATCH /users/:id returns 404 for a nonexistent user", async (t) => {
  t.mock.method(pool, "query", async () => [{ affectedRows: 0 }]);

  const res = await postJson("/users/999", { isAdmin: true }, "PATCH");

  assert.equal(res.status, 404);
});

test("DELETE /users/:id rejects deleting your own account, without touching the database", async (t) => {
  noDatabase(t);

  const res = await fetch(`${baseUrl}/users/1`, { method: "DELETE" });

  assert.equal(res.status, 400);
  assert.deepEqual(await res.json(), { error: "You can't delete your own account." });
});

test("DELETE /users/:id deletes another user", async (t) => {
  const queryMock = t.mock.method(pool, "query", async (sql: string, params: unknown[]) => {
    assert.match(sql, /DELETE FROM users WHERE id = \?/);
    assert.deepEqual(params, [2]);
    return [{ affectedRows: 1 }];
  });

  const res = await fetch(`${baseUrl}/users/2`, { method: "DELETE" });

  assert.equal(res.status, 204);
  assert.equal(queryMock.mock.callCount(), 1);
});
