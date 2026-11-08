import { test, before, after } from "node:test";
import assert from "node:assert/strict";
import express from "express";
import type { Server } from "node:http";
import { pool } from "../../db/pool";
import { inventoryRouter, parseEntryInput } from "./inventory";

let server: Server;
let baseUrl: string;

before(async () => {
  const app = express();
  app.use(express.json());
  // Stands in for requireApiAuth, mounted at the app level in server.ts.
  app.use((req, _res, next) => {
    req.userId = 1;
    next();
  });
  app.use("/api", inventoryRouter);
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

const VALID = { publisher: " Marvel ", series: " X-Men ", issue: "12", box: "b", copies: "2" };

test("parseEntryInput trims text, uppercases the box, and coerces numeric strings", () => {
  assert.deepEqual(parseEntryInput(VALID), {
    value: { publisher: "Marvel", series: "X-Men", issue: 12, box: "B", copies: 2 },
  });
});

test("parseEntryInput defaults copies to 1 and accepts issue #0 and negative issues", () => {
  const { copies: _omit, ...withoutCopies } = VALID;
  assert.deepEqual(parseEntryInput({ ...withoutCopies, issue: 0 }), {
    value: { publisher: "Marvel", series: "X-Men", issue: 0, box: "B", copies: 1 },
  });
  assert.ok("value" in parseEntryInput({ ...VALID, issue: -1 }));
});

test("parseEntryInput rejects each kind of bad field", () => {
  const bad: Array<[Record<string, unknown>, RegExp]> = [
    [{ publisher: "  " }, /Publisher is required/],
    [{ publisher: "x".repeat(65) }, /Publisher must be at most 64/],
    [{ series: "" }, /Series is required/],
    [{ series: "x".repeat(65) }, /Series must be at most 64/],
    [{ issue: "12a" }, /Issue number/],
    [{ issue: 1.5 }, /Issue number/],
    [{ issue: "" }, /Issue number/],
    [{ issue: 2 ** 31 }, /Issue number/],
    [{ box: "" }, /Box must be/],
    [{ box: "AB" }, /Box must be/],
    [{ box: "#" }, /Box must be/],
    [{ copies: 0 }, /Copies must be/],
    [{ copies: 101 }, /Copies must be/],
    [{ copies: "two" }, /Copies must be/],
  ];
  for (const [override, message] of bad) {
    const result = parseEntryInput({ ...VALID, ...override });
    assert.ok("error" in result, `expected an error for ${JSON.stringify(override)}`);
    assert.match(result.error, message);
  }
});

test("GET /inventory lists entries", async (t) => {
  t.mock.method(pool, "query", async () => [[{ series_id: 7, publisher: "Marvel", series: "X-Men", issue: 1, box: "A", copies: 2 }]]);

  const res = await fetch(`${baseUrl}/inventory`);

  assert.equal(res.status, 200);
  assert.equal(((await res.json()) as unknown[]).length, 1);
});

test("GET /inventory/:seriesId/:issue 404s for a non-numeric key without touching the database", async (t) => {
  noDatabase(t);
  const res = await fetch(`${baseUrl}/inventory/abc/1`);
  assert.equal(res.status, 404);
});

test("GET /inventory/:seriesId/:issue 404s when the entry doesn't exist", async (t) => {
  t.mock.method(pool, "query", async () => [[]]);
  const res = await fetch(`${baseUrl}/inventory/7/1`);
  assert.equal(res.status, 404);
});

test("POST /inventory rejects invalid input without touching the database", async (t) => {
  noDatabase(t);

  const res = await send("/inventory", "POST", { ...VALID, box: "" });

  assert.equal(res.status, 400);
  assert.deepEqual(await res.json(), { error: "Box must be a single letter or digit." });
});

test("POST /inventory turns a business-rule violation into a 409 with its message", async (t) => {
  t.mock.method(pool, "getConnection", async () => ({
    query: async (sql: string) => {
      if (/FROM series WHERE title/.test(sql)) return [[{ id: 7, title: "X-Men", publisher: "DC" }]];
      throw new Error(`unexpected query: ${sql}`);
    },
    beginTransaction: async () => {},
    commit: async () => {},
    rollback: async () => {},
    release: () => {},
  }));

  const res = await send("/inventory", "POST", VALID);

  assert.equal(res.status, 409);
  assert.match(((await res.json()) as { error: string }).error, /already filed under publisher "DC"/);
});

test("an unexpected database error reaches the app's error handler as a 500", async (t) => {
  t.mock.method(pool, "query", async () => {
    throw new Error("connection lost");
  });

  const res = await fetch(`${baseUrl}/inventory`);

  assert.equal(res.status, 500);
});

test("PATCH /inventory/:seriesId/:issue rejects invalid input without touching the database", async (t) => {
  noDatabase(t);
  const res = await send("/inventory/7/1", "PATCH", { ...VALID, copies: 0 });
  assert.equal(res.status, 400);
});

test("POST /inventory/:seriesId/:issue/remove-copy 404s for a non-numeric key without touching the database", async (t) => {
  noDatabase(t);
  const res = await send("/inventory/7/x/remove-copy", "POST");
  assert.equal(res.status, 404);
});

test("DELETE /inventory/:seriesId/:issue 404s for a non-numeric key without touching the database", async (t) => {
  noDatabase(t);
  const res = await send("/inventory/7/1.5", "DELETE");
  assert.equal(res.status, 404);
});
