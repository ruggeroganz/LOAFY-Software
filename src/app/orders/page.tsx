import { desc, eq, inArray } from "drizzle-orm";
import { getDb } from "@/db";
import { orderLines, orders, products } from "@/db/schema";
import Link from "next/link";
import { mapTitleAction } from "@/app/actions";
import { OrderStatus, PageHeader } from "@/components/ui";
import { formatDate } from "@/lib/dates";
import { getSettings, getUnmappedTitles } from "@/lib/inventory";
import { shopifyConfigured } from "@/lib/shopify";
import { SyncButton } from "./sync-button";

const CHANNEL: Record<string, string> = { shopify: "Shopify", retail: "Retailer", manual: "Other" };

export const metadata = { title: "Orders" };

export default async function OrdersPage() {
  const db = getDb();
  const [recent, unmapped, catalogue, settings] = await Promise.all([
    db.select().from(orders).orderBy(desc(orders.orderedOn), desc(orders.id)).limit(150),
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
      <div className="flex flex-wrap items-start justify-between gap-3">
        <PageHeader title="Orders">New orders wait here for your approval. Nothing ships, and no label or invoice is created, until you approve.</PageHeader>
        <div className="flex gap-2">
          <Link href="/retailers" className="btn">Retailers</Link>
          <Link href="/orders/new" className="btn btn-primary">New order</Link>
        </div>
      </div>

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

      {[
        { title: "Needs you", empty: "Nothing is waiting for you.", rows: recent.filter((o) => o.status === "pending" || o.status === "attention") },
        { title: "On standby", empty: null, rows: recent.filter((o) => o.status === "standby") },
        { title: "Done", empty: "No orders recorded yet.", rows: recent.filter((o) => o.status === "fulfilled" || o.status === "cancelled") },
      ].map(
        (group) =>
          (group.rows.length > 0 || group.empty) && (
            <section key={group.title} className="card mb-4 overflow-hidden">
              <h2 className="border-b border-stone-200 px-3 py-2.5 text-sm font-semibold">
                {group.title}
                {group.title !== "Done" && group.rows.length > 0 && <span className="ml-2 rounded-full bg-brand px-2 py-0.5 text-xs text-white">{group.rows.length}</span>}
              </h2>
              {group.rows.length === 0 && <p className="p-3 text-sm text-stone-500">{group.empty}</p>}
              <ul className="divide-y divide-stone-100">
                {group.rows.map((order) => (
                  <li key={order.id}>
                    <Link href={`/orders/${order.id}`} className="flex flex-wrap items-start justify-between gap-x-4 gap-y-1 p-3 hover:bg-stone-50">
                      <span className="min-w-0 text-sm">
                        <span className={`block ${order.cancelled ? "text-stone-400 line-through" : ""}`}>
                          <span className="font-medium">{order.customer || CHANNEL[order.channel] || order.channel}</span>
                          <span className="text-stone-500"> · {order.ref}</span>
                        </span>
                        <span className="block text-stone-600">
                          {lines.filter((l) => l.orderId === order.id).map((l) => `${l.qty} × ${l.name ?? l.title}`).join(", ")}
                        </span>
                        {order.attention && order.status !== "fulfilled" && <span className="mt-0.5 block text-xs text-amber-800">{order.attention}</span>}
                      </span>
                      <span className="flex items-center gap-2 text-xs text-stone-500">
                        {CHANNEL[order.channel] ?? order.channel} · {formatDate(order.orderedOn)}
                        {group.title !== "Done" || order.cancelled ? <OrderStatus status={order.status} /> : order.channel === "retail" && order.invoiceNumber && !order.paidOn ? <span className="rounded-full bg-amber-50 px-2 py-0.5 font-medium text-amber-800">Unpaid</span> : null}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            </section>
          ),
      )}
    </>
  );
}
