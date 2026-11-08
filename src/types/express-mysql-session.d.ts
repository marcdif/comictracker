// express-mysql-session ships no type declarations — this covers just the
// surface src/web/auth.ts uses.
declare module "express-mysql-session" {
  import type session from "express-session";

  interface MySQLStoreOptions {
    createDatabaseTable?: boolean;
    clearExpired?: boolean;
    checkExpirationInterval?: number;
    schema?: {
      tableName?: string;
      columnNames?: { session_id?: string; expires?: string; data?: string };
    };
  }

  type MySQLStoreClass = new (options: MySQLStoreOptions, connection?: unknown) => session.Store;

  function MySQLStoreFactory(sessionModule: typeof session): MySQLStoreClass;
  export = MySQLStoreFactory;
}
