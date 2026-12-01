"use server";

import { eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { getDb } from "@/db";
import { inbound } from "@/db/schema";
import { SESSION_COOKIE, sessionToken } from "@/lib/auth";
import { isIsoDate, localDate } from "@/lib/dates";
import { importStartingData, parseStartingData } from "@/lib/import";
import { addMovement, buildResolver, cancelOrder, mapTitle, receiveInbound, recordOrder, setSetting } from "@/lib/inventory";
import { applyStocktake, compareCounts, parseCountReport, type Comparison } from "@/lib/reconcile";
import { shopifyConfigured, syncShopify } from "@/lib/shopify";

export type Result = { ok: boolean; message: string } | null;

const fail = (message: string): Result => ({ ok: false, message });
const done = (message: string): Result => ({ ok: true, message });
const text = (form: FormData, name: string) => String(form.get(name) ?? "").trim();
const dateOrToday = (form: FormData, name: string) => (isIsoDate(text(form, name)) ? text(form, name) : localDate());
const describe = (error: unknown) => (error instanceof Error ? error.message : "Something went wrong");

function wholeNumber(value: string): number | null {
  const n = Number(value);
  return value !== "" && Number.isInteger(n) ? n : null;
}

// --------------------------------------------------------------- sign in

export async function login(_: Result, form: FormData): Promise<Result> {
  const password = process.env.APP_PASSWORD;
  if (!password) return fail("No password is set for this app yet. Add APP_PASSWORD in the hosting settings.");
  if (text(form, "password") !== password) return fail("That password is not right.");
  (await cookies()).set(SESSION_COOKIE, await sessionToken(password), {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: 60 * 60 * 24 * 90,
    path: "/",
  });
  redirect("/");
}

export async function logout(): Promise<void> {
  (await cookies()).delete(SESSION_COOKIE);
  redirect("/login");
}

// ---------------------------------------------------------- stock changes

export async function recordShipment(_: Result, form: FormData): Promise<Result> {
  const channel = text(form, "channel");
  if (channel !== "retail" && channel !== "shopify" && channel !== "manual") return fail("Choose where the order came from.");

  let lines: { title: string; qty: number }[];
  try {
    lines = (JSON.parse(text(form, "lines")) as { sku: string; qty: number }[])
      .filter((l) => l.sku)
      .map((l) => ({ title: l.sku, qty: Number(l.qty) }));
  } catch {
    return fail("Could not read the order lines.");
  }
  if (lines.length === 0) return fail("Add at least one item.");
  if (lines.some((l) => !Number.isInteger(l.qty) || l.qty <= 0)) return fail("Every quantity must be a whole number above zero.");

  const db = getDb();
  const resolve = await buildResolver(db);
  if (lines.some((l) => resolve(l.title).productId === null)) return fail("One of the items is not in the catalogue.");

  let ref = text(form, "ref");
  // Shopify references are stored as "#1234" so a later sync recognises the order.
  if (channel === "shopify") {
    if (!ref) return fail("Enter the Shopify order number so it is not counted twice when Shopify syncs.");
    ref = `#${ref.replace(/^#/, "")}`;
  }
  const orderedOn = dateOrToday(form, "date");
  const created = await recordOrder(
    db,
    { channel, ref: ref || `Manual ${orderedOn} ${Date.now().toString(36)}`, customer: text(form, "customer"), orderedOn, lines, deductStock: true },
    resolve,
  );
  if (created === null) return fail(`An order with reference "${ref}" is already recorded.`);
  revalidatePath("/", "layout");
  redirect("/orders");
}

export async function recordAdjustment(_: Result, form: FormData): Promise<Result> {
  const kind = text(form, "kind");
  const productId = wholeNumber(text(form, "productId"));
  const qty = wholeNumber(text(form, "qty"));
  if (productId === null) return fail("Choose an item.");
  if (qty === null || qty === 0) return fail("Enter a whole number other than zero.");
  if (kind === "receipt" && qty < 0) return fail("Received stock must be a positive number.");
  try {
    await addMovement(getDb(), {
      productId,
      qty,
      type: kind === "receipt" ? "receipt" : "adjustment",
      occurredOn: dateOrToday(form, "date"),
      note: text(form, "note"),
    });
  } catch (error) {
    return fail(describe(error));
  }
  revalidatePath("/", "layout");
  redirect("/");
}

// ----------------------------------------------------------------- orders

export async function cancelOrderAction(form: FormData): Promise<void> {
  const id = wholeNumber(text(form, "id"));
  if (id !== null) await cancelOrder(getDb(), id, localDate());
  revalidatePath("/", "layout");
}

export async function mapTitleAction(form: FormData): Promise<void> {
  const key = text(form, "key");
  const target = text(form, "productId");
  const multiplier = wholeNumber(text(form, "multiplier")) ?? 1;
  if (!key || !target || multiplier < 1) return;
  await mapTitle(getDb(), key, { productId: target === "ignore" ? null : Number(target), multiplier });
  revalidatePath("/", "layout");
}

export async function syncShopifyAction(): Promise<Result> {
  if (!shopifyConfigured()) return fail("Shopify is not connected yet. See Settings for what is needed.");
  try {
    const r = await syncShopify(getDb());
    revalidatePath("/", "layout");
    return done(`Checked ${r.fetched} Shopify orders: ${r.added} new, ${r.cancelled} cancelled.`);
  } catch (error) {
    return fail(describe(error));
  }
}

// --------------------------------------------------------------- incoming

export async function addInbound(_: Result, form: FormData): Promise<Result> {
  const lines = parseCountReport(text(form, "lines"));
  if (lines.length === 0) return fail("Enter one item per line: the SKU, then the quantity.");
  const eta = text(form, "eta");
  if (eta && !isIsoDate(eta)) return fail("The arrival date is not valid.");

  const db = getDb();
  const resolve = await buildResolver(db);
  const rows = [];
  const unknown = [];
  for (const line of lines) {
    const match = resolve(line.label);
    if (match.productId === null || line.qty <= 0) unknown.push(line.label);
    else rows.push({ productId: match.productId, qty: line.qty * match.multiplier, eta: eta || null, note: text(form, "note") || null });
  }
  if (unknown.length > 0) return fail(`Nothing was added. Not recognised: ${unknown.join(", ")}`);
  await db.insert(inbound).values(rows);
  revalidatePath("/", "layout");
  return done(`Added ${rows.length} incoming ${rows.length === 1 ? "line" : "lines"}.`);
}

export async function receiveInboundAction(form: FormData): Promise<void> {
  const id = wholeNumber(text(form, "id"));
  if (id !== null) await receiveInbound(getDb(), id, localDate());
  revalidatePath("/", "layout");
}

export async function removeInboundAction(form: FormData): Promise<void> {
  const id = wholeNumber(text(form, "id"));
  if (id !== null) await getDb().delete(inbound).where(eq(inbound.id, id));
  revalidatePath("/", "layout");
}

// -------------------------------------------------------------- reconcile

export async function compareCountsAction(report: string): Promise<Comparison | null> {
  const lines = parseCountReport(report);
  return lines.length === 0 ? null : compareCounts(getDb(), lines);
}

export async function applyStocktakeAction(accepted: { productId: number; counted: number }[], note: string): Promise<Result> {
  if (!accepted.every((a) => Number.isInteger(a.productId) && Number.isInteger(a.counted))) return fail("Could not read the counts.");
  const applied = await applyStocktake(getDb(), accepted, localDate(), note.trim() || "Warehouse count");
  revalidatePath("/", "layout");
  return done(`Updated ${applied} ${applied === 1 ? "item" : "items"} to match the warehouse count.`);
}

// --------------------------------------------------------------- settings

export async function saveSettings(_: Result, form: FormData): Promise<Result> {
  const lead = wholeNumber(text(form, "leadTimeDays"));
  const cover = wholeNumber(text(form, "targetCoverDays"));
  const container = wholeNumber(text(form, "containerUnits"));
  const share = wholeNumber(text(form, "orderNowPercent"));
  if (lead === null || lead < 1 || lead > 365) return fail("Lead time must be between 1 and 365 days.");
  if (cover === null || cover < 1 || cover > 730) return fail("Target stock must be between 1 and 730 days.");
  if (container === null || container < 1) return fail("Container size must be at least 1.");
  if (share === null || share < 1 || share > 100) return fail("The order-now threshold must be between 1 and 100%.");
  const db = getDb();
  await setSetting(db, "leadTimeDays", lead);
  await setSetting(db, "targetCoverDays", cover);
  await setSetting(db, "containerUnits", container);
  await setSetting(db, "orderNowShare", share / 100);
  revalidatePath("/", "layout");
  return done("Saved.");
}

export async function importData(_: Result, form: FormData): Promise<Result> {
  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0) return fail("Choose the starting-data file first.");
  try {
    const r = await importStartingData(getDb(), parseStartingData(await file.text()));
    revalidatePath("/", "layout");
    return done(
      `Loaded opening stock for ${r.opening} items, ${r.costs} costs and ${r.orders} past orders` +
        (r.skippedOrders ? ` (${r.skippedOrders} were already there).` : "."),
    );
  } catch (error) {
    return fail(describe(error));
  }
}
