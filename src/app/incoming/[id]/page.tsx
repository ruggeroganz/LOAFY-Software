import Link from "next/link";
import { notFound } from "next/navigation";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { inbound, products, purchaseOrders } from "@/db/schema";
import { deletePurchaseOrder, receivePurchaseOrder } from "@/app/actions";
import { PageHeader } from "@/components/ui";
import { SUPPLIER_GROUPS } from "@/lib/catalog";
import { formatDate, localDate } from "@/lib/dates";
import { getOverview } from "@/lib/inventory";
import { Planner } from "./planner";

export default async function PurchaseOrderPage({ params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id);
  const db = getDb();
  const [po] = Number.isInteger(id) ? await db.select().from(purchaseOrders).where(eq(purchaseOrders.id, id)) : [];
  if (!po) notFound();
  const unit = SUPPLIER_GROUPS.find((g) => g.key === po.supplierGroup)?.unit ?? "items";
  const back = <Link href="/incoming" className="text-sm text-stone-500 hover:underline">← Incoming</Link>;

  if (po.status !== "draft") {
    const rows = await db.select({ qty: inbound.qty, receivedOn: inbound.receivedOn, sku: products.sku, name: products.name }).from(inbound).innerJoin(products, eq(products.id, inbound.productId)).where(eq(inbound.poId, id));
    return (
      <div className="mx-auto max-w-3xl">
        {back}
        <PageHeader title={po.title}>
          {po.status === "received" ? "Received." : `Ordered ${po.orderedOn ? formatDate(po.orderedOn) : ""}${po.eta ? `, expected ${formatDate(po.eta)}` : ""}.`}
          {po.anchorCustomer && ` Shared with ${po.anchorCustomer} (${po.anchorUnits}).`} {po.note}
        </PageHeader>
        <ul className="card mb-4 divide-y divide-stone-100">
          {rows.map((r) => <li key={r.sku} className="flex justify-between p-3 text-sm"><span>{r.name} <span className="text-stone-500">({r.sku})</span></span><span className="font-medium tabular-nums">{r.qty}</span></li>)}
        </ul>
        {po.status === "ordered" && <form action={receivePurchaseOrder}><input type="hidden" name="id" value={po.id} /><button className="btn btn-primary">It has all arrived: add to stock</button></form>}
      </div>
    );
  }

  const { rows } = await getOverview(db, localDate());
  const planned = Object.fromEntries((JSON.parse(po.lines) as { productId: number; qty: number }[]).map((l) => [l.productId, l.qty]));
  const items = rows
    .filter((r) => r.product.supplierGroup === po.supplierGroup && r.product.reorder)
    .map((r) => ({
      productId: r.product.id,
      sku: r.product.sku,
      name: r.product.name,
      onHand: r.forecast.onHand,
      runsOut: r.forecast.runOutDate && r.forecast.coverDays! <= 730 ? formatDate(r.forecast.runOutDate) : r.forecast.runOutDate ? "2+ years" : "n/a",
      suggested: r.forecast.suggestedQty,
    }));
  return (
    <div className="mx-auto max-w-3xl">
      {back}
      <PageHeader title="Plan a supplier order">Start from the suggested quantities, fit them around the private-label order sharing the container, then send the list to the supplier.</PageHeader>
      <Planner po={po} items={items} initial={planned} unit={unit} />
      <form action={deletePurchaseOrder} className="mt-6"><input type="hidden" name="id" value={po.id} /><button className="text-sm text-stone-500 underline">Delete this draft</button></form>
    </div>
  );
}
