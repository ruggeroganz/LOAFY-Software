import Link from "next/link";
import { notFound } from "next/navigation";
import { desc, eq } from "drizzle-orm";
import { getDb } from "@/db";
import { aliases, movements } from "@/db/schema";
import { PageHeader, StatusChip } from "@/components/ui";
import { addDays, formatDate, localDate } from "@/lib/dates";
import { getOverview, salesByProduct } from "@/lib/inventory";
import { money } from "@/lib/orders";
import { DetailsForm } from "./details-form";

const TYPE_LABEL: Record<string, string> = {
  opening: "Opening stock",
  receipt: "Received",
  sale: "Shipped",
  adjustment: "Correction",
  stocktake: "Warehouse count",
};

/** Units sold in each of the last 12 calendar months, oldest first. */
function monthlySales(sales: { date: string; qty: number }[], today: string) {
  const months: { key: string; label: string; units: number }[] = [];
  const cursor = new Date(`${today.slice(0, 7)}-01T00:00:00Z`);
  cursor.setUTCMonth(cursor.getUTCMonth() - 11);
  for (let i = 0; i < 12; i++) {
    const key = cursor.toISOString().slice(0, 7);
    months.push({ key, label: cursor.toLocaleString("en-CA", { month: "short", timeZone: "UTC" }), units: 0 });
    cursor.setUTCMonth(cursor.getUTCMonth() + 1);
  }
  for (const sale of sales) {
    const month = months.find((m) => m.key === sale.date.slice(0, 7));
    if (month) month.units += sale.qty;
  }
  return months;
}

export default async function ProductPage({ params }: { params: Promise<{ sku: string }> }) {
  const { sku } = await params;
  const db = getDb();
  const today = localDate();
  const { rows, settings } = await getOverview(db, today);
  const row = rows.find((r) => r.product.sku === decodeURIComponent(sku));
  if (!row) notFound();
  const { product, forecast: f } = row;

  const [ledger, names, sales] = await Promise.all([
    db.select().from(movements).where(eq(movements.productId, product.id)).orderBy(desc(movements.occurredOn), desc(movements.id)).limit(200),
    db.select().from(aliases).where(eq(aliases.productId, product.id)),
    salesByProduct(db, addDays(today, -400)),
  ]);
  const months = monthlySales(sales.get(product.id) ?? [], today);
  const peak = Math.max(1, ...months.map((m) => m.units));

  const facts = [
    ["On hand", f.onHand],
    ["Incoming", f.incoming],
    ["Sold, last 90 days", f.units90],
    ["Sold, last 12 months", f.units365],
    ["Runs out", f.runOutDate ? formatDate(f.runOutDate) : "n/a"],
    ["Order by", f.orderByDate ? formatDate(f.orderByDate) : "n/a"],
    ["Suggested order", f.suggestedQty],
  ];

  return (
    <>
      <Link href="/" className="text-sm text-stone-500 hover:underline">
        ← Stock
      </Link>
      <div className="mt-2 flex flex-wrap items-center gap-3">
        <PageHeader title={product.name} />
        <span className="mb-6">
          <StatusChip status={f.status} reorder={product.reorder} />
        </span>
      </div>
      <p className="-mt-5 mb-6 text-sm text-stone-500">{product.sku}</p>

      <dl className="card mb-4 grid grid-cols-2 gap-x-4 gap-y-3 p-4 sm:grid-cols-4">
        {facts.map(([label, value]) => (
          <div key={label}>
            <dt className="text-xs text-stone-500">{label}</dt>
            <dd className="text-lg font-semibold tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>

      <DetailsForm product={product} defaultLimit={money(settings.defaultMaxLabelCents)} />

      <section className="card mb-4 p-4">
        <h2 className="text-sm font-semibold">Units sold per month</h2>
        <div className="mt-4 flex h-32 items-end gap-1.5">
          {months.map((m) => (
            <div key={m.key} className="flex h-full flex-1 flex-col items-center justify-end gap-1">
              <span className="text-xs text-stone-600 tabular-nums">{m.units || ""}</span>
              <div className="w-full rounded-t bg-brand" style={{ height: `${(m.units / peak) * 75}%`, minHeight: m.units ? 2 : 0 }} />
              <span className="text-xs text-stone-500">{m.label}</span>
            </div>
          ))}
        </div>
      </section>

      <section className="card mb-4 overflow-hidden">
        <h2 className="border-b border-stone-200 px-3 py-2.5 text-sm font-semibold">Stock history</h2>
        {ledger.length === 0 ? (
          <p className="p-4 text-sm text-stone-500">No stock movements yet.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <tbody className="divide-y divide-stone-100">
                {ledger.map((m) => (
                  <tr key={m.id}>
                    <td className="td text-stone-600">{formatDate(m.occurredOn)}</td>
                    <td className="td">{TYPE_LABEL[m.type] ?? m.type}</td>
                    <td className="td text-stone-600">{m.note}</td>
                    <td className={`td num font-medium ${m.qty < 0 ? "text-red-700" : "text-emerald-700"}`}>
                      {m.qty > 0 ? `+${m.qty}` : m.qty}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {names.length > 0 && (
        <section className="card p-4">
          <h2 className="text-sm font-semibold">Also known as</h2>
          <ul className="mt-2 space-y-1 text-sm text-stone-700">
            {names.map((a) => (
              <li key={a.id}>
                {a.label}
                {a.multiplier > 1 && <span className="text-stone-500"> (counts as {a.multiplier})</span>}
                <span className="text-stone-400"> · {a.source}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
