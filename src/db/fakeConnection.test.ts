// Shared by the repo tests. Named *.test.ts so `npm run build` strips it
// from dist/ like the tests themselves (it holds no tests of its own).
import { pool } from "./pool";

type Handler = (sql: string, params: any[]) => unknown;

/**
 * Mocks pool.getConnection() with a fake transaction connection. Each query
 * is answered by the first [pattern, handler] whose regex matches its SQL;
 * an unmatched query fails the test. Returns the recorded calls/lifecycle.
 */
export function mockConnection(t: any, routes: Array<[RegExp, Handler]>) {
  const calls: Array<{ sql: string; params: any[] }> = [];
  const lifecycle: string[] = [];
  const conn = {
    async query(sql: string, params: any[] = []) {
      calls.push({ sql, params });
      const route = routes.find(([pattern]) => pattern.test(sql));
      if (!route) throw new Error(`unexpected query: ${sql}`);
      return route[1](sql, params);
    },
    beginTransaction: async () => void lifecycle.push("begin"),
    commit: async () => void lifecycle.push("commit"),
    rollback: async () => void lifecycle.push("rollback"),
    release: () => void lifecycle.push("release"),
  };
  t.mock.method(pool, "getConnection", async () => conn);
  return { calls, lifecycle, sqlOf: (re: RegExp) => calls.filter((c) => re.test(c.sql)) };
}
