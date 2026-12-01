"use client";

import { useState } from "react";
import { savePurchaseOrder } from "@/app/actions";
import { Notice } from "@/components/ui";
import { useFormAction } from "@/components/use-form-action";

export type PlannerItem = { productId: number; sku: string; name: string; onHand: number; runsOut: string; suggested: number };
type Po = { id: number; title: string; anchorCustomer: string | null; anchorUnits: number; containerUnits: number | null; eta: string | null; note: string | null };

export function Planner({ po, items, initial, unit }: { po: Po; items: PlannerItem[]; initial: Record<number, number>; unit: string }) {
  const [result, onSubmit, pending] = useFormAction(savePurchaseOrder);
  const [qty, setQty] = useState<Record<number, number>>(initial);
  const [anchor, setAnchor] = useState(po.anchorUnits);
  const [capacity, setCapacity] = useState(po.containerUnits ?? 0);
  const [title, setTitle] = useState(po.title);

  const lines = items.filter((i) => (qty[i.productId] ?? 0) > 0).map((i) => ({ productId: i.productId, qty: qty[i.productId] }));
  const ours = lines.reduce((sum, l) => sum + l.qty, 0);
  const used = ours + anchor;
  const free = capacity - used;
  const message = [`Hi, we would like to order the following ${unit} (${title}):`, "", ...items.filter((i) => (qty[i.productId] ?? 0) > 0).map((i) => `${i.sku}  ${i.name}: ${qty[i.productId]}`), "", `Total: ${ours} pcs`].join("\n");

  return (
    <form onSubmit={onSubmit} className="space-y-4">
      <input type="hidden" name="id" value={po.id} />
      <input type="hidden" name="lines" value={JSON.stringify(lines)} />

      <section className="card grid gap-3 p-4 sm:grid-cols-2">
        <div className="sm:col-span-2"><label className="label" htmlFor="title">Name</label><input id="title" name="title" value={title} onChange={(e) => setTitle(e.target.value)} className="input" /></div>
        <div><label className="label" htmlFor="anchorCustomer">Sharing the container with</label><input id="anchorCustomer" name="anchorCustomer" defaultValue={po.anchorCustomer ?? ""} className="input" placeholder="Private-label customer" /></div>
        <div><label className="label" htmlFor="anchorUnits">Their units</label><input id="anchorUnits" name="anchorUnits" type="number" min={0} value={anchor} onChange={(e) => setAnchor(Number(e.target.value))} className="input num" /></div>
        <div><label className="label" htmlFor="containerUnits">Container holds</label><input id="containerUnits" name="containerUnits" type="number" min={0} value={capacity} onChange={(e) => setCapacity(Number(e.target.value))} className="input num" /><p className="hint">A 40HQ holds about 350 to 400 boxed mattresses. Leave 0 if this is not a container order.</p></div>
        <div><label className="label" htmlFor="eta">Expected arrival</label><input id="eta" name="eta" type="date" defaultValue={po.eta ?? ""} className="input" /></div>
        <div className="sm:col-span-2"><label className="label" htmlFor="note">Notes</label><input id="note" name="note" defaultValue={po.note ?? ""} className="input" placeholder="Deposit paid, container number…" /></div>
      </section>

      {capacity > 0 && (
        <section className="card p-4" aria-live="polite">
          <div className="flex justify-between text-sm">
            <span className="font-medium">{used} of {capacity} used</span>
            <span className={free < 0 ? "font-medium text-red-700" : "text-stone-600"}>{free < 0 ? `${-free} over` : `${free} free`}</span>
          </div>
          <div className="mt-2 flex h-3 overflow-hidden rounded-full bg-stone-100">
            <div className="bg-stone-400" style={{ width: `${Math.min(100, (anchor / capacity) * 100)}%` }} />
            <div className={free < 0 ? "bg-red-600" : "bg-brand"} style={{ width: `${Math.min(100 - Math.min(100, (anchor / capacity) * 100), (ours / capacity) * 100)}%` }} />
          </div>
          <p className="mt-2 text-xs text-stone-500">Grey: their {anchor}. Green: LOAFY&apos;s {ours}.</p>
        </section>
      )}

      <section className="card overflow-hidden">
        <div className="flex items-center justify-between border-b border-stone-200 px-3 py-2.5">
          <h2 className="text-sm font-semibold">LOAFY items ({ours})</h2>
          <button type="button" className="btn btn-small" onClick={() => setQty(Object.fromEntries(items.map((i) => [i.productId, i.suggested])))}>Use suggested</button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead><tr className="border-b border-stone-100"><th className="th">Item</th><th className="th num hidden sm:table-cell">On hand</th><th className="th hidden sm:table-cell">Runs out</th><th className="th num hidden sm:table-cell">Suggested</th><th className="th num">Order</th></tr></thead>
            <tbody className="divide-y divide-stone-100">
              {items.map((i) => (
                <tr key={i.productId}>
                  <td className="td whitespace-normal!">
                    <span className="font-medium">{i.name}</span>
                    <div className="text-xs text-stone-500">{i.sku}</div>
                    <div className="text-xs text-stone-500 sm:hidden">{i.onHand} on hand{i.suggested > 0 && ` · suggest ${i.suggested}`}</div>
                  </td>
                  <td className="td num hidden sm:table-cell">{i.onHand}</td>
                  <td className="td hidden text-stone-600 sm:table-cell">{i.runsOut}</td>
                  <td className="td num hidden text-stone-600 sm:table-cell">{i.suggested || ""}</td>
                  <td className="td num"><input type="number" min={0} step={1} value={qty[i.productId] ?? 0} onChange={(e) => setQty({ ...qty, [i.productId]: Number(e.target.value) })} className="input num ml-auto w-20" aria-label={`Order quantity for ${i.name}`} /></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="card p-4">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold">Message for the supplier</h2>
          <button type="button" className="btn btn-small" onClick={() => navigator.clipboard.writeText(message)}>Copy</button>
        </div>
        <pre className="mt-2 overflow-x-auto rounded-lg bg-stone-100 p-3 font-mono text-xs whitespace-pre-wrap">{message}</pre>
        <p className="hint">Paste this into WeChat.</p>
      </section>

      <div className="flex flex-wrap gap-2">
        <button name="intent" value="save" className="btn" disabled={pending}>Save draft</button>
        <button name="intent" value="place" className="btn btn-primary" disabled={pending}>I have placed this order</button>
      </div>
      <Notice result={result} />
    </form>
  );
}
