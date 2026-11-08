import mysql from "mysql2/promise";

/**
 * Connection settings: DATABASE_URL (e.g. mysql://user:pass@host:3306/comictracker)
 * wins if set; otherwise the discrete DB_HOST/DB_PORT/DB_USER/DB_PASSWORD/DB_NAME
 * vars are used — the same DB_* vars the original Python ComicTracker read, so an
 * existing deployment's environment keeps working unchanged.
 */
export function hasDatabaseConfig(): boolean {
  return Boolean(process.env.DATABASE_URL || process.env.DB_HOST);
}

function poolOptions(): mysql.PoolOptions {
  const common: mysql.PoolOptions = {
    charset: "utf8mb4_general_ci",
    connectionLimit: 10,
    // Keep DATETIME/TIMESTAMP columns as JS Dates in UTC rather than shifting
    // them by the Node process's local offset.
    timezone: "Z",
    // TINYINT(1) columns (e.g. users.is_admin) come back as real booleans
    // instead of 0/1.
    typeCast(field, next) {
      if (field.type === "TINY" && field.length === 1) {
        const value = field.string();
        return value === null ? null : value === "1";
      }
      return next();
    },
  };
  if (process.env.DATABASE_URL) {
    return { uri: process.env.DATABASE_URL, ...common };
  }
  return {
    host: process.env.DB_HOST,
    port: Number(process.env.DB_PORT ?? 3306),
    user: process.env.DB_USER,
    password: process.env.DB_PASSWORD,
    database: process.env.DB_NAME ?? "comictracker",
    ...common,
  };
}

export const pool = mysql.createPool(poolOptions());

// Run every connection's session in UTC so NOW()/CURRENT_TIMESTAMP written to
// DATETIME columns agree with the `timezone: "Z"` read conversion above.
pool.pool.on("connection", (connection) => {
  connection.query("SET time_zone = '+00:00'");
});
