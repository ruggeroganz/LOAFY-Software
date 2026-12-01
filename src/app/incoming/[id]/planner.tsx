"use client";

import { useState } from "react";
import { savePurchaseOrder } from "@/app/actions";
import { Notice } from "@/components/ui";
import { useFormAction } from "@/components/use-form-action";
import { CONTAINERS, planContainer, type PrivateLabelLine } from "@/lib/container";

export type PlannerItem = { productId: number; sku: string; name: string; onHand: number; runsOut: string; suggested: number; cbm: number | null; costUsd: number; dutyPercent: number | null };
type Po = { id: number; title: string; anchorCustomer: string | null; capacityCbm: number; fxRate: number; dutyPercent: number; freight: number; other: number; eta: string | null; note: string | null };

const cad = (value: number) => new Intl.NumberFormat("en-CA", { style: "currency", currency: "CAD" }).format(value);
const cbm = (value: number) => `${value.toFixed(1)} m³`;
const BLANK: PrivateLabelLine = { name: "", qty: 0, cbm: 0, weightKg: 0, costUsd: 0, sellCad: 0 };

export function Planner({ po, items, initialQty, initialCost, initialPl, gstPercent, unit }: { po: Po; items: PlannerItem[]; initialQty: Record<number, number>; initialCost: Record<number, number>; initialPl: PrivateLabelLine[]; gstPercent: number; unit: string }) {
  const [result, onSubmit, pending] = useFormAction(savePurchaseOrder);
  const [qty, setQty] = useState(initialQty);
  const [cost, setCost] = useState(initialCost);
  const [pl, setPl] = useState<PrivateLabelLine[]>(initialPl.length > 0 ? initialPl : [BLANK]);
  const [capacity, setCapacity] = useState(po.capacityCbm);
  const [fx, setFx] = useState(po.fxRate);
  const [duty, setDuty] = useState(po.dutyPercent);
  const [freight, setFreight] = useState(po.freight);
  const [other, setOther] = useState(po.other);
  const [title, setTitle] = useState(po.title);

  const own = items.filter((i) => (qty[i.productId] ?? 0) > 0).map((i) => ({ productId: i.productId, qty: qty[i.productId], costUsd: cost[i.productId] ?? 0, cbm: i.cbm, dutyPercent: i.dutyPercent }));
  const plan = planContainer({ own, privateLabel: pl, capacityCbm: capacity, fxRate: fx, dutyPercent: duty, gstPercent, freightCad: freight, otherCad: other });
  const landed = new Map(plan.landed.map((l) => [l.productId, l.unitCad]));
  const plWeight = pl.reduce((sum, l) => sum + l.qty * l.weightKg, 0);
  const share = (value: number) => (capacity > 0 ? Math.max(0, Math.min(100, (value / capacity) * 100)) : 0);
  const setPlLine = (index: number, patch: Partial<PrivateLabelLine>) => setPl(pl.map((l, i) => (i === index ? { ...l, ...patch } : l)));
  const number = (value: string) => (Number.isFinite(Number(value)) ? Number(value) : 0);

  const message = [
    `Order: ${title}`,
    "",
    `LOAFY (${plan.ownUnits} pcs, ${cbm(plan.ownCbm)}):`,
    ...items.filter((i) => (qty[i.productId] ?? 0) > 0).map((i) => `  ${i.sku}  ${i.name}: ${qty[i.productId]}`),
    ...(plan.privateLabelUnits > 0 ? ["", `${po.anchorCustomer || "Private label"} (${plan.privateLabelUnits} pcs, ${cbm(plan.privateLabelCbm)}):`, ...pl.filter((l) => l.qty > 0).map((l) => `  ${l.name}: ${l.qty}`)] : []),
    "",
    `Total: ${plan.ownUnits + plan.privateLabelUnits} pcs, ${cbm(plan.ownCbm + plan.privateLabelCbm)}`,
  ].join("\n");

  const field = (id: string, label: string, value: number, set: (n: number) => void, step = "0.01", hint?: string) => (
    <div>
      <label className="label" htmlFor={id}>{label}</label>
      <input id={id} name={id} type="number" min={0} step={step} value={value} onChange={(e) => set(number(e.target.value))} className="input num" />
      {hint && <p className="hint">{hint}</p>}
    </div>
  );

  return (
    <form onSubmit={onSubmit} className="space-y-4">
      <input type="hidden" name="id" value={po.id} />
      <input type="hidden" name="lines" value={JSON.stringify(own.map(({ productId, qty: q, costUsd }) => ({ productId, qty: q, costUsd })))} />
      <input type="hidden" name="plLines" value={JSON.stringify(pl)} />

      <section className="card grid gap-3 p-4 sm:grid-cols-2">
        <div className="sm:col-span-2"><label className="label" htmlFor="title">Name</label><input id="title" name="title" value={title} onChange={(e) => setTitle(e.target.value)} className="input" /></div>
        <div>
          <label className="label" htmlFor="capacityCbm">Container space (m³)</label>
          <input id="capacityCbm" name="capacityCbm" type="number" min={0} step="0.1" value={capacity} onChange={(e) => setCapacity(number(e.target.value))} className="input num" />
          <div className="mt-1 flex gap-2">
            {CONTAINERS.map((c) => <button key={c.name} type="button" className="btn btn-small" onClick={() => setCapacity(c.cbm)}>{c.name} ({c.cbm})</button>)}
          </div>
        </div>
        <div><label className="label" htmlFor="eta">Expected arrival</label><input id="eta" name="eta" type="date" defaultValue={po.eta ?? ""} className="input" /></div>
        <div className="sm:col-span-2"><label className="label" htmlFor="note">Notes</label><input id="note" name="note" defaultValue={po.note ?? ""} className="input" placeholder="Deposit paid, container number…" /></div>
      </section>

      <section className="card sticky top-2 z-[5] p-4 shadow-sm" aria-live="polite">
        <div className="flex justify-between text-sm">
          <span className="font-medium">{cbm(plan.ownCbm + plan.privateLabelCbm)} of {cbm(capacity)} used</span>
          <span className={plan.freeCbm < 0 ? "font-medium text-red-700" : "text-stone-600"}>{plan.freeCbm < 0 ? `${cbm(-plan.freeCbm)} over` : `${cbm(plan.freeCbm)} free`}</span>
        </div>
        <div className="mt-2 flex h-3 overflow-hidden rounded-full bg-stone-100">
          <div className="bg-brand" style={{ width: `${share(plan.ownCbm)}%` }} />
          <div className={plan.freeCbm < 0 ? "bg-red-600" : "bg-stone-400"} style={{ width: `${Math.min(100 - share(plan.ownCbm), share(plan.privateLabelCbm))}%` }} />
        </div>
        <p className="mt-2 text-xs text-stone-500">
          Green: LOAFY, {plan.ownUnits} {unit}, {cbm(plan.ownCbm)}. Grey: private label, {plan.privateLabelUnits} pcs, {cbm(plan.privateLabelCbm)}.
        </p>
        {plan.freeCbm > 0 && plan.roomFor.some((r) => r.units > 0) && (
          <p className="mt-1 text-xs text-stone-700">Room for {plan.roomFor.filter((r) => r.units > 0).map((r) => `${r.units} more ${r.name}`).join(", or ")}.</p>
        )}
        {plan.unsizedProductIds.length > 0 && (
          <p className="mt-1 text-xs text-amber-800">No box size for {items.filter((i) => plan.unsizedProductIds.includes(i.productId)).map((i) => i.name).join(", ")}: their space is not counted. Add it on the item&apos;s page.</p>
        )}
      </section>

      <section className="card overflow-hidden">
        <div className="flex items-center justify-between border-b border-stone-200 px-3 py-2.5">
          <h2 className="text-sm font-semibold">1. LOAFY order ({plan.ownUnits})</h2>
          <button type="button" className="btn btn-small" onClick={() => setQty(Object.fromEntries(items.map((i) => [i.productId, i.suggested])))}>Use suggested</button>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead><tr className="border-b border-stone-100"><th className="th">Item</th><th className="th num hidden sm:table-cell">On hand</th><th className="th hidden md:table-cell">Runs out</th><th className="th num hidden sm:table-cell">Suggested</th><th className="th num">Order</th><th className="th num">US$ each</th><th className="th num hidden sm:table-cell">Landed</th></tr></thead>
            <tbody className="divide-y divide-stone-100">
              {items.map((i) => (
                <tr key={i.productId}>
                  <td className="td whitespace-normal!">
                    <span className="font-medium">{i.name}</span>
                    <div className="text-xs text-stone-500">{i.sku}{i.cbm !== null && ` · ${i.cbm.toFixed(2)} m³`}</div>
                    <div className="text-xs text-stone-500 sm:hidden">{i.onHand} on hand{i.suggested > 0 && ` · suggest ${i.suggested}`}{landed.has(i.productId) && ` · lands ${cad(landed.get(i.productId)!)}`}</div>
                  </td>
                  <td className="td num hidden sm:table-cell">{i.onHand}</td>
                  <td className="td hidden text-stone-600 md:table-cell">{i.runsOut}</td>
                  <td className="td num hidden text-stone-600 sm:table-cell">{i.suggested || ""}</td>
                  <td className="td num"><input type="number" min={0} step={1} value={qty[i.productId] ?? 0} onChange={(e) => setQty({ ...qty, [i.productId]: Math.round(number(e.target.value)) })} className="input num ml-auto w-16 px-2" aria-label={`Order quantity for ${i.name}`} /></td>
                  <td className="td num"><input type="number" min={0} step="0.01" value={cost[i.productId] ?? 0} onChange={(e) => setCost({ ...cost, [i.productId]: number(e.target.value) })} className="input num ml-auto w-20 px-2" aria-label={`Supplier price for ${i.name}`} /></td>
                  <td className="td num hidden text-stone-700 sm:table-cell">{landed.has(i.productId) ? cad(landed.get(i.productId)!) : ""}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <section className="card space-y-3 p-4">
        <h2 className="text-sm font-semibold">2. Private-label order ({plan.privateLabelUnits})</h2>
        <div><label className="label" htmlFor="anchorCustomer">Customer</label><input id="anchorCustomer" name="anchorCustomer" defaultValue={po.anchorCustomer ?? ""} className="input" /></div>
        {pl.map((line, i) => (
          <fieldset key={i} className="grid grid-cols-6 gap-2 border-t border-stone-100 pt-3">
            <legend className="sr-only">Private-label item {i + 1}</legend>
            <label className="col-span-4 text-xs text-stone-600 sm:col-span-2">Item<input value={line.name} onChange={(e) => setPlLine(i, { name: e.target.value })} className="input mt-1" placeholder='12" Queen' /></label>
            <label className="col-span-2 text-xs text-stone-600 sm:col-span-1">Units<input type="number" min={0} step={1} value={line.qty} onChange={(e) => setPlLine(i, { qty: Math.round(number(e.target.value)) })} className="input num mt-1" aria-label={`Units of private-label item ${i + 1}`} /></label>
            <label className="col-span-3 text-xs text-stone-600 sm:col-span-1">m³ each<input type="number" min={0} step="0.001" value={line.cbm} onChange={(e) => setPlLine(i, { cbm: number(e.target.value) })} className="input num mt-1" /></label>
            <label className="col-span-3 text-xs text-stone-600 sm:col-span-1">kg each<input type="number" min={0} step="0.1" value={line.weightKg} onChange={(e) => setPlLine(i, { weightKg: number(e.target.value) })} className="input num mt-1" /></label>
            <label className="col-span-3 text-xs text-stone-600 sm:col-span-1">Cost US$<input type="number" min={0} step="0.01" value={line.costUsd} onChange={(e) => setPlLine(i, { costUsd: number(e.target.value) })} className="input num mt-1" /></label>
            <label className="col-span-3 text-xs text-stone-600 sm:col-span-1">Sell C$<input type="number" min={0} step="0.01" value={line.sellCad} onChange={(e) => setPlLine(i, { sellCad: number(e.target.value) })} className="input num mt-1" /></label>
            {pl.length > 1 && <button type="button" className="col-span-6 justify-self-start text-xs text-stone-500 underline sm:col-span-1 sm:self-end sm:pb-3" onClick={() => setPl(pl.filter((_, j) => j !== i))}>Remove</button>}
          </fieldset>
        ))}
        <button type="button" className="btn btn-small" onClick={() => setPl([...pl, BLANK])}>Add another item</button>
        {plan.privateLabelUnits > 0 && (
          <p className="text-sm text-stone-700">
            Sells for {cad(plan.privateLabel.revenueCad)}, costs {cad(plan.privateLabel.costCad)}: <span className="font-medium">{cad(plan.privateLabel.profitCad)} profit</span>
            {plWeight > 0 && <span className="text-stone-500"> · {Math.round(plWeight).toLocaleString("en-CA")} kg</span>}
          </p>
        )}
      </section>

      <section className="card space-y-3 p-4">
        <h2 className="text-sm font-semibold">3. Costs on LOAFY&apos;s goods</h2>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          {field("fxRate", "C$ per US$", fx, setFx, "0.0001")}
          {field("dutyPercent", "Duty (%), default", duty, setDuty, "0.1")}
          {field("freight", "Freight LOAFY pays (C$)", freight, setFreight, "0.01")}
          {field("other", "Other costs (C$)", other, setOther, "0.01")}
        </div>
        <p className="hint">Items with their own duty rate use it; the default covers the rest. Enter 0 for freight when the customer&apos;s order covers the container. Freight is spread across LOAFY&apos;s items by the space each takes.</p>
        <dl className="grid grid-cols-2 gap-x-4 gap-y-2 text-sm sm:grid-cols-4">
          <div><dt className="text-xs text-stone-500">Goods</dt><dd className="font-medium tabular-nums">{cad(plan.ownProductCad)}</dd></div>
          <div><dt className="text-xs text-stone-500">Duty</dt><dd className="font-medium tabular-nums">{cad(plan.ownDutyCad)}</dd></div>
          <div><dt className="text-xs text-stone-500">Landed total</dt><dd className="font-semibold tabular-nums">{cad(plan.ownLandedCad)}</dd></div>
          <div><dt className="text-xs text-stone-500">GST at the border (claimed back)</dt><dd className="font-medium tabular-nums">{cad(plan.gstCad)}</dd></div>
        </dl>
      </section>

      <section className="card p-4">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold">Summary for the supplier</h2>
          <button type="button" className="btn btn-small" onClick={() => navigator.clipboard.writeText(message)}>Copy</button>
        </div>
        <pre className="mt-2 overflow-x-auto rounded-lg bg-stone-100 p-3 font-mono text-xs whitespace-pre-wrap">{message}</pre>
      </section>

      <div className="flex flex-wrap gap-2">
        <button name="intent" value="save" className="btn" disabled={pending}>Save draft</button>
        <button name="intent" value="place" className="btn btn-primary" disabled={pending}>I have placed this order</button>
      </div>
      <p className="hint">Suppliers usually ask for 30% of the goods on ordering. When the order arrives and you add it to stock, each item&apos;s landed cost is updated from these figures.</p>
      <Notice result={result} />
    </form>
  );
}
