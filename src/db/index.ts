import { createClient } from "@libsql/client";
import { drizzle } from "drizzle-orm/libsql";
import * as schema from "./schema";

export function createDb(url: string, authToken?: string) {
  return drizzle(createClient({ url, authToken }), { schema });
}

export type Db = ReturnType<typeof createDb>;

const globalForDb = globalThis as unknown as { loafyDb?: Db };

/** Shared connection. Local file in development, Turso (hosted) in production. */
export function getDb(): Db {
  globalForDb.loafyDb ??= createDb(
    process.env.DATABASE_URL ?? "file:local.db",
    process.env.DATABASE_AUTH_TOKEN,
  );
  return globalForDb.loafyDb;
}
