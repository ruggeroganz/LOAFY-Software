/**
 * Prepares the database: creates or upgrades the tables, loads the SKU
 * catalogue, and (if present) loads private starting data from
 * data/private/starting-data.json. Safe to run on every deploy.
 */
import { existsSync, readFileSync } from "node:fs";
import { migrate } from "drizzle-orm/libsql/migrator";
import { getDb } from "../src/db";
import { importStartingData, parseStartingData } from "../src/lib/import";
import { seedCatalog } from "../src/lib/inventory";

const STARTING_DATA = "data/private/starting-data.json";

async function main() {
  const db = getDb();
  await migrate(db, { migrationsFolder: "drizzle" });
  await seedCatalog(db);
  console.log("Database ready, catalogue loaded.");
  if (existsSync(STARTING_DATA)) {
    const result = await importStartingData(db, parseStartingData(readFileSync(STARTING_DATA, "utf8")));
    console.log("Starting data:", result);
  }
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
