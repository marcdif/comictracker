import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import session from "express-session";
import type { Server } from "node:http";
import { pool } from "../db/pool";
import { hashPassword } from "../auth/password";
import {
  requireApiAuth,
  requirePageAuth,
  requireAdminApiAuth,
  requireAdminPageAuth,
  publicAuthRouter,
  protectedAuthRouter,
} from "./auth";

function fakeReqRes(sessionData: Record<string, unknown> = {}) {
  const req: any = { session: sessionData };
  let statusCode: number | undefined;
  let jsonBody: unknown;
  let redirectedTo: string | undefined;
  const res: any = {
    status(code: number) {
      statusCode = code;
      return this;
    },
    json(body: unknown) {
      jsonBody = body;
      return this;
    },
    redirect(url: string) {
      redirectedTo = url;
      return this;
    },
  };
  return { req, res, getStatus: () => statusCode, getJson: () => jsonBody, getRedirect: () => redirectedTo };
}

test("requireApiAuth responds 401 JSON when there's no session", () => {
  const { req, res, getStatus, getJson } = fakeReqRes();
  let nextCalled = false;

  requireApiAuth(req, res, () => {
    nextCalled = true;
  });

  assert.equal(nextCalled, false);
  assert.equal(getStatus(), 401);
  assert.deepEqual(getJson(), { error: "Not logged in" });
});

test("requireApiAuth sets req.userId and calls next() when a session exists", () => {
  const { req, res } = fakeReqRes({ userId: 7 });
  let nextCalled = false;

  requireApiAuth(req, res, () => {
    nextCalled = true;
  });

  assert.equal(nextCalled, true);
  assert.equal(req.userId, 7);
});

test("requirePageAuth redirects to /login when there's no session", () => {
  const { req, res, getRedirect } = fakeReqRes();
  let nextCalled = false;

  requirePageAuth(req, res, () => {
    nextCalled = true;
  });

  assert.equal(nextCalled, false);
  assert.equal(getRedirect(), "/login");
});

test("requirePageAuth sets req.userId and calls next() when a session exists", () => {
  const { req, res } = fakeReqRes({ userId: 7 });
  let nextCalled = false;

  requirePageAuth(req, res, () => {
    nextCalled = true;
  });

  assert.equal(nextCalled, true);
  assert.equal(req.userId, 7);
});

test("requireAdminApiAuth responds 403 JSON for a non-admin user", async (t) => {
  t.mock.method(pool, "query", async () => [[{ id: 1, username: "alice", is_admin: false }]]);
  const { req, res, getStatus, getJson } = fakeReqRes();
  req.userId = 1;
  let nextCalled = false;

  await requireAdminApiAuth(req, res, () => {
    nextCalled = true;
  });

  assert.equal(nextCalled, false);
  assert.equal(getStatus(), 403);
  assert.deepEqual(getJson(), { error: "Admin access required" });
});

test("requireAdminApiAuth calls next() for an admin user", async (t) => {
  t.mock.method(pool, "query", async () => [[{ id: 1, username: "alice", is_admin: true }]]);
  const { req, res } = fakeReqRes();
  req.userId = 1;
  let nextCalled = false;

  await requireAdminApiAuth(req, res, () => {
    nextCalled = true;
  });

  assert.equal(nextCalled, true);
});

test("requireAdminPageAuth redirects non-admins to /inventory", async (t) => {
  t.mock.method(pool, "query", async () => [[{ id: 1, username: "alice", is_admin: false }]]);
  const { req, res, getRedirect } = fakeReqRes();
  req.userId = 1;
  let nextCalled = false;

  await requireAdminPageAuth(req, res, () => {
    nextCalled = true;
  });

  assert.equal(nextCalled, false);
  assert.equal(getRedirect(), "/inventory");
});

test("requireAdminPageAuth calls next() for an admin user", async (t) => {
  t.mock.method(pool, "query", async () => [[{ id: 1, username: "alice", is_admin: true }]]);
  const { req, res } = fakeReqRes();
  req.userId = 1;
  let nextCalled = false;

  await requireAdminPageAuth(req, res, () => {
    nextCalled = true;
  });

  assert.equal(nextCalled, true);
});

let server: Server;
let baseUrl: string;

before(async () => {
  const app = express();
  app.use(express.json());
  app.use(session({ secret: "test-secret", resave: false, saveUninitialized: false }));
  app.use("/api", publicAuthRouter);
  app.use("/api", requireApiAuth);
  app.use("/api", protectedAuthRouter);
  server = app.listen(0);
  await new Promise<void>((resolve) => server.once("listening", resolve));
  const address = server.address();
  const port = typeof address === "object" && address ? address.port : 0;
  baseUrl = `http://127.0.0.1:${port}/api`;
});

after(() => {
  server.close();
});

function postJson(path: string, body: unknown, cookie?: string) {
  return fetch(`${baseUrl}${path}`, {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {}) },
    body: JSON.stringify(body),
  });
}

test("POST /auth/login rejects a missing username or password without touching the database", async (t) => {
  t.mock.method(pool, "query", async () => {
    throw new Error("this test must not touch the database");
  });

  const res = await postJson("/auth/login", { username: "alice" });
  assert.equal(res.status, 400);
});

test("POST /auth/login rejects an unknown username", async (t) => {
  t.mock.method(pool, "query", async () => [[]]);

  const res = await postJson("/auth/login", { username: "nobody", password: "whatever" });

  assert.equal(res.status, 401);
  assert.deepEqual(await res.json(), { error: "Invalid username or password" });
});

test("POST /auth/login rejects a wrong password", async (t) => {
  const passwordHash = await hashPassword("correct-password");
  t.mock.method(pool, "query", async () => [[{ id: 1, username: "alice", password_hash: passwordHash }]]);

  const res = await postJson("/auth/login", { username: "alice", password: "wrong-password" });

  assert.equal(res.status, 401);
});

test("POST /auth/login succeeds with correct credentials and sets a session cookie", async (t) => {
  const passwordHash = await hashPassword("correct-password");
  t.mock.method(pool, "query", async () => [[{ id: 1, username: "alice", password_hash: passwordHash, is_admin: false }]]);

  const res = await postJson("/auth/login", { username: "alice", password: "correct-password" });

  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { id: 1, username: "alice" });
  assert.ok(res.headers.get("set-cookie"));
});

test("GET /auth/me and POST /auth/logout require an existing session", async () => {
  const meRes = await fetch(`${baseUrl}/auth/me`);
  assert.equal(meRes.status, 401);

  const logoutRes = await fetch(`${baseUrl}/auth/logout`, { method: "POST" });
  assert.equal(logoutRes.status, 401);
});

test("GET /auth/me returns the logged-in user, including admin status, once a session cookie is presented", async (t) => {
  const passwordHash = await hashPassword("correct-password");
  t.mock.method(pool, "query", async () => [[{ id: 1, username: "alice", password_hash: passwordHash, is_admin: true }]]);

  const loginRes = await postJson("/auth/login", { username: "alice", password: "correct-password" });
  const cookie = loginRes.headers.get("set-cookie")!.split(";")[0];

  const meRes = await fetch(`${baseUrl}/auth/me`, { headers: { Cookie: cookie } });

  assert.equal(meRes.status, 200);
  assert.deepEqual(await meRes.json(), { id: 1, username: "alice", isAdmin: true });
});
