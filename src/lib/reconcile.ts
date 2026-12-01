import type { Db } from "@/db";
import { movements, products } from "@/db/schema";
import { buildResolver, stockByProduct } from "./inventory";

export type CountLine = { label: string; qty: number };

/**
 * Reads a pasted warehouse report: one item per line, the code first and the
 * count last, separated by tabs, commas or spaces. Lines without a trailing
 * whole number (headers, totals, blanks) are skipped.
 */
export function parseCountReport(text: string): CountLine[] {
  const lines: CountLine[] = [];
  for (const raw of text.split(/\r?\n/)) {
    const match = raw.trim().match(/^(.*?)[\s,;:\t]+(-?\d+)\.?$/);
    if (!match) continue;
    const label = match[1].replace(/[\s,;:\t]+$/, "").trim();
    if (label) lines.push({ label, qty: Number(match[2]) });
  }
  return lines;
}

export type CountDifference = {
  productId: number;
  sku: string;
  name: string;
  system: number;
  counted: number;
  difference: number;
};

export type Comparison = {
  /** Items where the warehouse count disagrees with the app. */
  differences: CountDifference[];
  matched: number;
  /** Report lines the app could not tie to a product. */
  unknown: CountLine[];
  /** Products the app holds stock for that the report never mentions. */
  missing: { sku: string; name: string; system: number }[];
};

/** Compares a warehouse count against the ledger, adding up codes that share a product. */
export async function compareCounts(db: Db, lines: CountLine[]): Promise<Comparison> {
  const [resolve, stock, all] = await Promise.all([buildResolver(db), stockByProduct(db), db.select().from(products).orderBy(products.sort)]);
  const counted = new Map<number, number>();
  const unknown: CountLine[] = [];
  for (const line of lines) {
    // A report row may carry a description after the code; fall back to the first field.
    const full = resolve(line.label);
    const match = full.known ? full : resolve(line.label.split(/[\t,;]/)[0]);
    if (!match.known) unknown.push(line);
    else if (match.productId !== null) {
      counted.set(match.productId, (counted.get(match.productId) ?? 0) + line.qty * match.multiplier);
    }
  }

  const differences: CountDifference[] = [];
  const missing: Comparison["missing"] = [];
  let matched = 0;
  for (const p of all) {
    const system = stock.get(p.id) ?? 0;
    const count = counted.get(p.id);
    if (count === undefined) {
      if (system !== 0) missing.push({ sku: p.sku, name: p.name, system });
    } else if (count === system) matched += 1;
    else differences.push({ productId: p.id, sku: p.sku, name: p.name, system, counted: count, difference: count - system });
  }
  return { differences, matched, unknown, missing };
}

/** Writes a correcting ledger entry for each accepted difference, so the app matches the count. */
export async function applyStocktake(
  db: Db,
  accepted: { productId: number; counted: number }[],
  occurredOn: string,
  note: string,
): Promise<number> {
  const stock = await stockByProduct(db);
  const corrections = accepted
    .map((a) => ({ productId: a.productId, qty: a.counted - (stock.get(a.productId) ?? 0) }))
    .filter((c) => c.qty !== 0);
  if (corrections.length > 0) {
    await db.insert(movements).values(corrections.map((c) => ({ ...c, type: "stocktake", occurredOn, note })));
  }
  return corrections.length;
}
