import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { migrate } from "drizzle-orm/libsql/migrator";
import { eq } from "drizzle-orm";
import { createDb, type Db } from "@/db";
import { products } from "@/db/schema";
import { seedCatalog } from "./inventory";

/** A fresh database on disk with the tables and catalogue in place. */
export async function testDb(): Promise<Db> {
  const db = createDb(`file:${path.join(mkdtempSync(path.join(tmpdir(), "loafy-")), "test.db")}`);
  await migrate(db, { migrationsFolder: "drizzle" });
  await seedCatalog(db);
  return db;
}

export async function productId(db: Db, sku: string): Promise<number> {
  const [row] = await db.select().from(products).where(eq(products.sku, sku));
  if (!row) throw new Error(`No product ${sku}`);
  return row.id;
}
