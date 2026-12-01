import Link from "next/link";
import { notFound } from "next/navigation";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { orderLines, orders, products, retailers } from "@/db/schema";
import { approveOrder, cancelOrderAction, completeStep, saveShipTo, standbyOrder, togglePaid } from "@/app/actions";
import { AddressFields } from "@/components/address-fields";
import { OrderStatus } from "@/components/ui";
import { formatDate } from "@/lib/dates";
import { labelLimitCents } from "@/lib/fulfil";
import { getSettings } from "@/lib/inventory";
import { formatAddress, money, parseAddress, warehouseEmail } from "@/lib/orders";

const STEP_STATE: Record<string, string> = { done: "Done", skipped: "Not needed", todo: "To do" };

function Step({ title, state, children }: { title: string; state: string; children?: React.ReactNode }) {
  return (
    <li className="p-4">
      <div className="flex items-center justify-between gap-3">
        <h3 className="text-sm font-semibold">{title}</h3>
        <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${state === "done" ? "bg-emerald-50 text-emerald-800" : "bg-stone-100 text-stone-600"}`}>{STEP_STATE[state]}</span>
      </div>
      {children && <div className="mt-2 text-sm text-stone-700">{children}</div>}
    </li>
  );
}

export default async function OrderPage({ params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id);
  const db = getDb();
  const [order] = Number.isInteger(id) ? await db.select().from(orders).where(eq(orders.id, id)) : [];
  if (!order) notFound();
  const [lines, allRetailers, settings] = await Promise.all([
    db.select({ qty: orderLines.qty, title: orderLines.title, product: products }).from(orderLines).leftJoin(products, eq(products.id, orderLines.productId)).where(eq(orderLines.orderId, id)),
    db.select().from(retailers).orderBy(retailers.name),
    getSettings(db),
  ]);
  const shipTo = parseAddress(order.shipTo);
  const known = lines.filter((l) => l.product !== null).map((l) => ({ qty: l.qty, product: l.product! }));
  const open = order.status === "pending" || order.status === "standby" || order.status === "attention";
  const overLimit = order.status === "attention" && order.attention?.startsWith("The cheapest label is");
  // The first unfinished step is the one a person may need to do by hand.
  const manualStep = order.status !== "attention" ? null : order.labelStep === "todo" ? "label" : order.warehouseStep === "todo" ? "warehouse" : order.billingStep === "todo" ? "billing" : null;
  const email = warehouseEmail(order, shipTo, known.map((l) => ({ sku: l.product.sku, name: l.product.name, qty: l.qty })), false);
  const hidden = <input type="hidden" name="id" value={order.id} />;

  return (
    <div className="mx-auto max-w-3xl">
      <Link href="/orders" className="text-sm text-stone-500 hover:underline">← Orders</Link>
      <div className="mt-2 mb-1 flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-semibold tracking-tight">{order.customer || order.ref}</h1>
        <OrderStatus status={order.status} />
      </div>
      <p className="mb-5 text-sm text-stone-500">{order.ref} · {formatDate(order.orderedOn)}</p>

      {order.attention && open && (
        <section className="mb-4 rounded-xl border border-amber-200 bg-amber-50 p-4">
          <p className="text-sm font-medium">{order.attention}</p>
          {overLimit && (
            <div className="mt-3 flex flex-wrap gap-2">
              <form action={approveOrder}>{hidden}<input type="hidden" name="acceptRate" value="yes" /><button className="btn btn-primary">Book at this price</button></form>
              <form action={approveOrder}>{hidden}<button className="btn">Check rates again</button></form>
              <form action={standbyOrder}>{hidden}<button className="btn">Put on standby</button></form>
            </div>
          )}
        </section>
      )}

      {open && !overLimit && (
        <section className="card mb-4 flex flex-wrap items-center gap-2 p-4">
          <form action={approveOrder}>{hidden}<button className="btn btn-primary">{order.status === "attention" ? "Try again" : "Approve and fulfil"}</button></form>
          {order.status !== "standby" && <form action={standbyOrder}>{hidden}<button className="btn">Put on standby</button></form>}
          <form action={cancelOrderAction}>{hidden}<button className="btn">Cancel and restock</button></form>
          {order.status === "pending" && known.length > 0 && (
            <p className="w-full text-xs text-stone-500">
              Approving books the cheapest label if it is {money(labelLimitCents(known, settings))} or less, emails the warehouse, then {order.channel === "shopify" ? "sends tracking to Shopify" : order.channel === "retail" ? `${settings.invoiceMode === "send" ? "sends" : "drafts"} the Square invoice` : "finishes"}.
            </p>
          )}
        </section>
      )}

      <section className="card mb-4 p-4">
        <h2 className="text-sm font-semibold">Items</h2>
        <ul className="mt-2 space-y-1 text-sm">
          {lines.map((l, i) => (
            <li key={i}>
              {l.qty} × {l.product ? <>{l.product.name} <span className="text-stone-500">({l.product.sku})</span></> : <span className="text-amber-800">{l.title} (not recognised)</span>}
            </li>
          ))}
        </ul>
      </section>

      <section className="card mb-4 p-4">
        <h2 className="text-sm font-semibold">Ship to</h2>
        {shipTo ? <p className="mt-2 text-sm whitespace-pre-line text-stone-700">{formatAddress(shipTo)}</p> : <p className="mt-2 text-sm text-amber-800">No complete address yet.</p>}
        {open && order.labelStep === "todo" && (
          <details className="mt-3" open={!shipTo}>
            <summary className="cursor-pointer text-sm font-medium text-brand">Edit address{order.channel !== "shopify" && " or retailer"}</summary>
            <form action={saveShipTo} className="mt-3 space-y-3">
              {hidden}
              {order.channel !== "shopify" && (
                <div>
                  <label className="label" htmlFor="retailerId">Retailer</label>
                  <select id="retailerId" name="retailerId" defaultValue={order.retailerId ?? ""} className="input">
                    <option value="">Not a retailer order</option>
                    {allRetailers.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
                  </select>
                </div>
              )}
              <AddressFields value={shipTo ?? (order.shipTo ? (JSON.parse(order.shipTo) as never) : null)} />
              <button className="btn">Save</button>
            </form>
          </details>
        )}
      </section>

      {order.status !== "pending" && order.status !== "cancelled" && (
        <ol className="card mb-4 divide-y divide-stone-100">
          <Step title="1. Shipping label" state={order.labelStep}>
            {order.labelStep === "done" && (
              <p>
                {order.carrier} · {order.trackingUrl ? <a href={order.trackingUrl} className="underline">{order.tracking}</a> : order.tracking}
                {order.labelCostCents !== null && <> · cost {money(order.labelCostCents)}</>}
                {order.labelUrl && <> · <a href={order.labelUrl} className="underline">label</a></>}
              </p>
            )}
            {manualStep === "label" && !overLimit && (
              <form action={completeStep} className="mt-2 grid gap-3 sm:grid-cols-4">
                {hidden}<input type="hidden" name="step" value="label" />
                <div><label className="label" htmlFor="carrier">Carrier</label><input id="carrier" name="carrier" className="input" placeholder="Canpar" /></div>
                <div><label className="label" htmlFor="tracking">Tracking number</label><input id="tracking" name="tracking" className="input" required /></div>
                <div><label className="label" htmlFor="labelCost">Label cost ($)</label><input id="labelCost" name="labelCost" type="number" step="0.01" min="0" className="input num" /></div>
                <div className="flex items-end"><button className="btn w-full">Label booked</button></div>
              </form>
            )}
          </Step>
          <Step title="2. Warehouse email" state={order.warehouseStep}>
            {manualStep === "warehouse" && (
              <>
                <p className="font-medium">{email.subject}</p>
                <pre className="mt-2 overflow-x-auto rounded-lg bg-stone-100 p-3 font-mono text-xs whitespace-pre-wrap">{email.text}</pre>
                <form action={completeStep} className="mt-2">{hidden}<input type="hidden" name="step" value="warehouse" /><button className="btn">Mark as sent</button></form>
              </>
            )}
          </Step>
          <Step title={order.channel === "shopify" ? "3. Tracking sent to Shopify" : "3. Invoice"} state={order.billingStep}>
            {order.channel !== "shopify" && order.shippingChargeCents !== null && <p>Shipping to bill: {money(order.shippingChargeCents)}</p>}
            {order.invoiceNumber && <p>Invoice {order.invoiceUrl ? <a href={order.invoiceUrl} className="underline">{order.invoiceNumber}</a> : order.invoiceNumber}</p>}
            {manualStep === "billing" && (
              <form action={completeStep} className="mt-2 flex flex-wrap items-end gap-3">
                {hidden}<input type="hidden" name="step" value="billing" />
                {order.channel !== "shopify" && <div><label className="label" htmlFor="invoiceNumber">Invoice number</label><input id="invoiceNumber" name="invoiceNumber" className="input" /></div>}
                <button className="btn">Mark done</button>
              </form>
            )}
            {order.channel === "retail" && order.billingStep === "done" && (
              <form action={togglePaid} className="mt-2 flex items-center gap-3">
                {hidden}
                <span>{order.paidOn ? `Paid ${formatDate(order.paidOn)}` : "Not paid yet"}</span>
                <button className="btn btn-small">{order.paidOn ? "Mark unpaid" : "Mark paid"}</button>
              </form>
            )}
          </Step>
        </ol>
      )}

      {order.source && (
        <details className="card p-4">
          <summary className="cursor-pointer text-sm font-semibold">Original message</summary>
          <pre className="mt-2 overflow-x-auto font-mono text-xs whitespace-pre-wrap text-stone-700">{order.source}</pre>
        </details>
      )}
    </div>
  );
}
