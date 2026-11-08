import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { splitStatements } from "./migrate";

test("splitStatements splits on end-of-line semicolons and drops comment-only chunks", () => {
  const sql = "-- header comment\nCREATE TABLE a (x int);\n\n-- note\nUPDATE a\nSET x = 1;\n-- trailing comment\n";
  assert.deepEqual(splitStatements(sql), ["CREATE TABLE a (x int)", "UPDATE a\nSET x = 1"]);
});

test("schema.sql splits into its expected statements, all idempotent", () => {
  const schema = fs.readFileSync(path.join(__dirname, "schema.sql"), "utf-8");
  const statements = splitStatements(schema);

  assert.equal(statements.length, 8);
  for (const statement of statements) {
    assert.ok(!statement.includes(";"), `statement contains a stray semicolon: ${statement}`);
    if (statement.startsWith("CREATE TABLE")) assert.match(statement, /^CREATE TABLE IF NOT EXISTS/);
  }
});
