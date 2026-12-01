import Link from "next/link";
import { notFound } from "next/navigation";
import { eq } from "drizzle-orm";
import { getDb } from "@/db";
import { inbound, products, purchaseOrders } from "@/db/schema";
import { deletePurchaseOrder, receivePurchaseOrder, togglePurchaseOrderMilestone } from "@/app/actions";
import { PageHeader } from "@/components/ui";
import { SUPPLIER_GROUPS } from "@/lib/catalog";
import { addDays, formatDate, localDate } from "@/lib/dates";
import { SUPPLIER_STAGES, supplierTimeline, unitCbm } from "@/lib/container";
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
    const received = po.status === "received";
    const today = localDate();
    const stages = supplierTimeline({ orderedOn: po.orderedOn ?? po.createdOn, shippedOn: po.shippedOn, eta: po.eta, received }, today, addDays);
    const reached = stages.filter((stage) => stage.reached).length;
    const goodsUsd = [...(JSON.parse(po.lines) as { qty: number; costUsd?: number }[]), ...(JSON.parse(po.plLines) as { qty: number; costUsd: number }[])].reduce((sum, l) => sum + l.qty * (l.costUsd ?? 0), 0);
    const usd = (value: number) => new Intl.NumberFormat("en-CA", { style: "currency", currency: "USD", currencyDisplay: "code" }).format(value);
    const milestone = (key: "depositPaidOn" | "shippedOn" | "balancePaidOn", todo: string, doneLabel: string) => (
      <form action={togglePurchaseOrderMilestone} className="flex items-center justify-between gap-3 py-2">
        <input type="hidden" name="id" value={po.id} />
        <input type="hidden" name="milestone" value={key} />
        <span className="text-sm">{po[key] ? `${doneLabel} ${formatDate(po[key]!)}` : todo}</span>
        <button className="btn btn-small">{po[key] ? "Undo" : "Mark done"}</button>
      </form>
    );
    return (
      <div className="mx-auto max-w-3xl">
        {back}
        <PageHeader title={po.title}>
          {po.anchorUnits > 0 && `Shared with ${po.anchorCustomer ?? "a private-label customer"} (${po.anchorUnits} units). `}
          {po.note}
        </PageHeader>

        <section className="card mb-4 p-4">
          <h2 className="text-sm font-semibold">{received ? "Arrived" : `Expected ${formatDate(stages[3].date)}`}</h2>
          <ol className="mt-4 grid grid-cols-4" aria-label="Order progress">
            {stages.map((stage, i) => (
              <li key={stage.key} className="relative text-center" aria-current={i === reached - 1 ? "step" : undefined}>
                {i > 0 && <span className={`absolute top-2 right-1/2 -z-0 h-0.5 w-full ${stage.reached ? "bg-brand" : "bg-stone-200"}`} />}
                <span className={`relative z-[1] mx-auto block size-4 rounded-full border-2 ${stage.reached ? "border-brand bg-brand" : "border-stone-300 bg-white"}`} />
                <span className={`mt-2 block text-xs ${stage.reached ? "font-semibold" : "text-stone-500"}`}>{stage.label}</span>
                <span className="block text-[11px] text-stone-500">{stage.estimated && !stage.reached ? "about " : ""}{formatDate(stage.date).replace(/, \d{4}$/, "")}</span>
              </li>
            ))}
          </ol>
          {!received && <p className="mt-3 text-xs text-stone-500">Usual pace: goods ready about {SUPPLIER_STAGES.readyAfterDays} days after ordering, shipped {SUPPLIER_STAGES.shipsAfterReadyDays} days later, then about {SUPPLIER_STAGES.transitDays} days in transit.</p>}
        </section>

        <section className="card mb-4 divide-y divide-stone-100 px-4 py-2">
          {goodsUsd > 0 && <p className="py-2 text-sm text-stone-600">Goods total {usd(goodsUsd)}: {usd(goodsUsd * SUPPLIER_STAGES.depositShare)} deposit ({SUPPLIER_STAGES.depositShare * 100}%) on ordering, {usd(goodsUsd * (1 - SUPPLIER_STAGES.depositShare))} balance.</p>}
          {milestone("depositPaidOn", "Deposit not paid yet", "Deposit paid")}
          {milestone("shippedOn", "Not shipped yet", "Shipped")}
          {milestone("balancePaidOn", "Balance not paid yet", "Balance paid")}
        </section>

        <ul className="card mb-4 divide-y divide-stone-100">
          {rows.map((r) => <li key={r.sku} className="flex justify-between p-3 text-sm"><span>{r.name} <span className="text-stone-500">({r.sku})</span></span><span className="font-medium tabular-nums">{r.qty}</span></li>)}
        </ul>
        {received ? <p className="text-sm text-stone-600">Received and added to stock.</p> : <form action={receivePurchaseOrder}><input type="hidden" name="id" value={po.id} /><button className="btn btn-primary">It has all arrived: add to stock</button></form>}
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
      dutyPercent: r.product.dutyPercent,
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
