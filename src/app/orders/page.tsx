import { desc, eq, inArray } from "drizzle-orm";
import { getDb } from "@/db";
import { orderLines, orders, products } from "@/db/schema";
import { cancelOrderAction, mapTitleAction } from "@/app/actions";
import { PageHeader } from "@/components/ui";
import { formatDate } from "@/lib/dates";
import { getSettings, getUnmappedTitles } from "@/lib/inventory";
import { shopifyConfigured } from "@/lib/shopify";
import { SyncButton } from "./sync-button";

const CHANNEL: Record<string, string> = { shopify: "Shopify", retail: "Retailer", manual: "Other" };

export const metadata = { title: "Orders" };

export default async function OrdersPage() {
  const db = getDb();
  const [recent, unmapped, catalogue, settings] = await Promise.all([
    db.select().from(orders).orderBy(desc(orders.orderedOn), desc(orders.id)).limit(100),
    getUnmappedTitles(db),
    db.select().from(products).orderBy(products.sort),
    getSettings(db),
  ]);
  const lines = recent.length
    ? await db
        .select({ orderId: orderLines.orderId, title: orderLines.title, qty: orderLines.qty, sku: products.sku, name: products.name })
        .from(orderLines)
        .leftJoin(products, eq(products.id, orderLines.productId))
        .where(inArray(orderLines.orderId, recent.map((o) => o.id)))
    : [];

  return (
    <>
      <PageHeader title="Orders">Every order that has taken stock, newest first. Orders before the opening stock count are kept as sales history only.</PageHeader>

      <section className="card mb-4 flex flex-wrap items-center justify-between gap-3 p-4">
        <div className="text-sm">
          <p className="font-medium">Shopify</p>
          <p className="text-stone-600">
            {!shopifyConfigured()
              ? "Not connected yet. See Settings for what is needed."
              : settings.shopifyLastSync
                ? `Last checked ${formatDate(settings.shopifyLastSync)}.`
                : "Connected. Not checked yet."}
          </p>
        </div>
        <SyncButton />
      </section>

      {unmapped.length > 0 && (
        <section className="mb-4 rounded-xl border border-amber-200 bg-amber-50 p-4">
          <h2 className="text-sm font-semibold">Items the app does not recognise</h2>
          <p className="mt-1 text-sm text-stone-700">
            These were sold but have not reduced stock. Say which item each one is, or ignore it if it is not kept at the warehouse.
          </p>
          <ul className="mt-3 space-y-3">
            {unmapped.map((u) => (
              <li key={u.aliasKey}>
                <form action={mapTitleAction} className="flex flex-wrap items-end gap-2">
                  <input type="hidden" name="key" value={u.aliasKey} />
                  <div className="min-w-48 flex-1 text-sm">
                    <p className="font-medium">{u.title}</p>
                    <p className="text-xs text-stone-600">
                      {u.units} sold on {u.lines} order {u.lines === 1 ? "line" : "lines"}, last on {formatDate(u.lastSeen)}
                    </p>
                  </div>
                  <select name="productId" required className="input max-w-64" aria-label={`Item for ${u.title}`} defaultValue="">
                    <option value="">This is…</option>
                    <option value="ignore">Ignore (not warehouse stock)</option>
                    {catalogue.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} ({p.sku})
                      </option>
                    ))}
                  </select>
                  <label className="text-xs text-stone-600">
                    Units each
                    <input name="multiplier" type="number" min={1} step={1} defaultValue={1} className="input num mt-1 w-20" />
                  </label>
                  <button className="btn btn-primary">Save</button>
                </form>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="card divide-y divide-stone-100">
        {recent.length === 0 && <p className="p-4 text-sm text-stone-500">No orders recorded yet.</p>}
        {recent.map((order) => {
          const live = settings.trackingStart === null || order.orderedOn >= settings.trackingStart;
          return (
            <article key={order.id} className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1 p-3">
              <div className="min-w-0 text-sm">
                <p className={order.cancelled ? "text-stone-400 line-through" : ""}>
                  <span className="font-medium">{order.customer || CHANNEL[order.channel] || order.channel}</span>
                  <span className="text-stone-500"> · {order.ref}</span>
                </p>
                <p className="text-stone-600">
                  {lines
                    .filter((l) => l.orderId === order.id)
                    .map((l) => `${l.qty} × ${l.name ?? l.title}`)
                    .join(", ")}
                </p>
              </div>
              <div className="flex items-center gap-3 text-xs text-stone-500">
                <span>
                  {CHANNEL[order.channel] ?? order.channel} · {formatDate(order.orderedOn)}
                </span>
                {order.cancelled ? (
                  <span className="rounded-full bg-stone-100 px-2 py-0.5 font-medium">Cancelled</span>
                ) : (
                  live && (
                    <form action={cancelOrderAction}>
                      <input type="hidden" name="id" value={order.id} />
                      <button className="btn btn-small">Cancel and restock</button>
                    </form>
                  )
                )}
              </div>
            </article>
          );
        })}
      </section>
    </>
  );
}
