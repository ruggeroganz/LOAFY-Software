import Link from "next/link";
import { asc, desc, eq, isNull } from "drizzle-orm";
import { getDb } from "@/db";
import { inbound, products, purchaseOrders } from "@/db/schema";
import { createPurchaseOrder, receiveInboundAction, removeInboundAction } from "@/app/actions";
import { SUPPLIER_GROUPS } from "@/lib/catalog";
import { PageHeader } from "@/components/ui";
import { supplierTimeline } from "@/lib/container";
import { addDays, formatDate, localDate } from "@/lib/dates";
import { AddInboundForm } from "./add-form";

export const metadata = { title: "Incoming" };

export default async function IncomingPage() {
  const today = localDate();
  const pos = await getDb().select().from(purchaseOrders).orderBy(desc(purchaseOrders.id)).limit(20);
  const open = await getDb()
    .select({ id: inbound.id, qty: inbound.qty, eta: inbound.eta, note: inbound.note, sku: products.sku, name: products.name })
    .from(inbound)
    .innerJoin(products, eq(products.id, inbound.productId))
    .where(isNull(inbound.receivedOn))
    .orderBy(asc(inbound.eta), asc(products.sort));

  return (
    <>
      <PageHeader title="Incoming">
        Stock ordered from suppliers that has not arrived. It counts toward each item&apos;s cover, so the app stops asking you to
        reorder what is already on the water.
      </PageHeader>
      <section className="card mb-4 p-4">
        <h2 className="text-sm font-semibold">Supplier orders</h2>
        {pos.length > 0 && (
          <ul className="mt-2 divide-y divide-stone-100">
            {pos.map((po) => (
              <li key={po.id}>
                <Link href={`/incoming/${po.id}`} className="flex flex-wrap justify-between gap-2 py-2 text-sm hover:underline">
                  <span className="font-medium">{po.title}</span>
                  <span className="text-stone-500">{po.status === "draft" ? "Draft" : po.status === "ordered" ? `${po.shippedOn ? "Shipped" : "Ordered"}, expected ${formatDate(supplierTimeline({ orderedOn: po.orderedOn ?? po.createdOn, shippedOn: po.shippedOn, eta: po.eta, received: false }, today, addDays)[3].date)}` : "Received"}</span>
                </Link>
              </li>
            ))}
          </ul>
        )}
        <div className="mt-3 flex flex-wrap gap-2">
          {SUPPLIER_GROUPS.map((g) => (
            <form key={g.key} action={createPurchaseOrder}>
              <input type="hidden" name="group" value={g.key} />
              <button className="btn btn-small">Plan a {g.name.toLowerCase()} order</button>
            </form>
          ))}
        </div>
      </section>

      <div className="grid items-start gap-4 lg:grid-cols-2">
        <section className="card overflow-hidden">
          <h2 className="border-b border-stone-200 px-3 py-2.5 text-sm font-semibold">On order</h2>
          {open.length === 0 ? (
            <p className="p-4 text-sm text-stone-500">Nothing on order.</p>
          ) : (
            <ul className="divide-y divide-stone-100">
              {open.map((row) => (
                <li key={row.id} className="flex flex-wrap items-center justify-between gap-2 p-3 text-sm">
                  <div>
                    <p className="font-medium">
                      {row.qty} × {row.name}
                    </p>
                    <p className="text-xs text-stone-500">
                      {row.sku} · {row.eta ? `expected ${formatDate(row.eta)}` : "no arrival date"}
                      {row.note && ` · ${row.note}`}
                    </p>
                  </div>
                  <div className="flex gap-2">
                    <form action={receiveInboundAction}>
                      <input type="hidden" name="id" value={row.id} />
                      <button className="btn btn-primary btn-small">Mark received</button>
                    </form>
                    <form action={removeInboundAction}>
                      <input type="hidden" name="id" value={row.id} />
                      <button className="btn btn-small">Remove</button>
                    </form>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </section>
        <AddInboundForm />
      </div>
    </>
  );
}
