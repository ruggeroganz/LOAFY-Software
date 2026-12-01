import Link from "next/link";
import { getDb } from "@/db";
import { retailers } from "@/db/schema";
import { PageHeader } from "@/components/ui";
import { readerConfigured } from "@/lib/connect/read-order";
import { localDate } from "@/lib/dates";
import { getOverview } from "@/lib/inventory";
import { OrderForm, PasteForm } from "./forms";

export const metadata = { title: "New order" };

export default async function NewOrderPage() {
  const db = getDb();
  const today = localDate();
  const [{ rows }, allRetailers] = await Promise.all([getOverview(db, today), db.select().from(retailers).orderBy(retailers.name)]);
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <Link href="/orders" className="text-sm text-stone-500 hover:underline">← Orders</Link>
      <PageHeader title="New order">The order goes into your approval queue and reserves its stock. Nothing ships until you approve it.</PageHeader>
      <PasteForm connected={readerConfigured()} />
      <OrderForm products={rows.map((r) => ({ sku: r.product.sku, name: r.product.name, onHand: r.forecast.onHand }))} retailers={allRetailers.map((r) => ({ id: r.id, name: r.name }))} today={today} />
    </div>
  );
}
