import "dotenv/config";
import fs from "node:fs";
import path from "node:path";
import { pool } from "./pool";

/** Splits schema.sql into individual statements (on a `;` that ends a line), dropping comment-only chunks. */
export function splitStatements(sql: string): string[] {
  return sql
    .split(/;\s*$/m)
    .map((chunk) =>
      chunk
        .split("\n")
        .filter((line) => !line.trim().startsWith("--"))
        .join("\n")
        .trim()
    )
    .filter(Boolean);
}

export async function migrate(): Promise<void> {
  const schema = fs.readFileSync(path.join(__dirname, "schema.sql"), "utf-8");
  // One statement per query() rather than enabling mysql2's
  // multipleStatements option on the shared pool.
  for (const statement of splitStatements(schema)) {
    await pool.query(statement);
  }
}

if (require.main === module) {
  migrate()
    .then(() => {
      console.log("Migration complete.");
      return pool.end();
    })
    .catch((err) => {
      console.error("Migration failed:", err);
      process.exit(1);
    });
}
