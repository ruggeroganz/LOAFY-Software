import Link from "next/link";
import { notFound } from "next/navigation";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { inbound, products, purchaseOrders } from "@/db/schema";
import { deletePurchaseOrder, receivePurchaseOrder } from "@/app/actions";
import { PageHeader } from "@/components/ui";
import { SUPPLIER_GROUPS } from "@/lib/catalog";
import { formatDate, localDate } from "@/lib/dates";
import { unitCbm } from "@/lib/container";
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
          {po.anchorUnits > 0 && ` Shared with ${po.anchorCustomer ?? "a private-label customer"} (${po.anchorUnits} units).`} {po.note}
        </PageHeader>
        <ul className="card mb-4 divide-y divide-stone-100">
          {rows.map((r) => <li key={r.sku} className="flex justify-between p-3 text-sm"><span>{r.name} <span className="text-stone-500">({r.sku})</span></span><span className="font-medium tabular-nums">{r.qty}</span></li>)}
        </ul>
        {po.status === "ordered" && <form action={receivePurchaseOrder}><input type="hidden" name="id" value={po.id} /><button className="btn btn-primary">It has all arrived: add to stock</button></form>}
      </div>
    );
  }

  const { rows, settings } = await getOverview(db, localDate());
  const saved = JSON.parse(po.lines) as { productId: number; qty: number; costUsd?: number }[];
  const items = rows
    .filter((r) => r.product.supplierGroup === po.supplierGroup && r.product.reorder)
    .map((r) => ({
      productId: r.product.id,
      sku: r.product.sku,
      name: r.product.name,
      onHand: r.forecast.onHand,
      runsOut: r.forecast.runOutDate && r.forecast.coverDays! <= 730 ? formatDate(r.forecast.runOutDate) : r.forecast.runOutDate ? "2+ years" : "n/a",
      suggested: r.forecast.suggestedQty,
      cbm: unitCbm(r.product),
      costUsd: (r.product.costUsdCents ?? 0) / 100,
    }));
  const savedCost = new Map(saved.map((l) => [l.productId, l.costUsd]));
  return (
    <div className="mx-auto max-w-3xl">
      {back}
      <PageHeader title="Plan a supplier order">
        Set LOAFY&apos;s order first, then build the private-label order around it. Space, landed cost and the deal&apos;s profit update as you type.
      </PageHeader>
      <Planner
        po={{ id: po.id, title: po.title, anchorCustomer: po.anchorCustomer, capacityCbm: po.capacityCbm ?? 0, fxRate: po.fxRate ?? settings.fxRate, dutyPercent: po.dutyPercent ?? 0, freight: po.freightCents / 100, other: po.otherCents / 100, eta: po.eta, note: po.note }}
        items={items}
        initialQty={Object.fromEntries(saved.map((l) => [l.productId, l.qty]))}
        initialCost={Object.fromEntries(items.map((i) => [i.productId, savedCost.get(i.productId) ?? i.costUsd]))}
        initialPl={JSON.parse(po.plLines)}
        gstPercent={settings.taxPercent}
        unit={unit}
      />
      <form action={deletePurchaseOrder} className="mt-6"><input type="hidden" name="id" value={po.id} /><button className="text-sm text-stone-500 underline">Delete this draft</button></form>
    </div>
  );
}
