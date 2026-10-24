// db-migrate ships no type definitions; this declares only the programmatic API we use.
declare module 'db-migrate' {
  interface DBMigrateOptions {
    config: Record<string, unknown>;
    env: string;
    cwd?: string;
  }

  interface DBMigrateInstance {
    up(): Promise<unknown>;
  }

  const DBMigrate: {
    getInstance(isModule: boolean, options: DBMigrateOptions): DBMigrateInstance;
  };

  export default DBMigrate;
}
