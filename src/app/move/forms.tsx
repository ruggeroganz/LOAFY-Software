"use client";

import { useActionState, useState } from "react";
import { recordAdjustment, recordShipment } from "@/app/actions";
import { Notice } from "@/components/ui";
import { useFormAction } from "@/components/use-form-action";

export type ProductOption = { id: number; sku: string; name: string; onHand: number };

function ProductSelect({ products, valueKey, ...props }: { products: ProductOption[]; valueKey: "id" | "sku" } & React.ComponentProps<"select">) {
  return (
    <select className="input" required {...props}>
      <option value="">Choose an item…</option>
      {products.map((p) => (
        <option key={p.id} value={p[valueKey]}>
          {p.name} ({p.sku}) · {p.onHand} on hand
        </option>
      ))}
    </select>
  );
}

export function ShipmentForm({ products, today }: { products: ProductOption[]; today: string }) {
  const [result, onSubmit, pending] = useFormAction(recordShipment);
  const [lines, setLines] = useState([{ sku: "", qty: 1 }]);
  const update = (index: number, patch: Partial<(typeof lines)[number]>) =>
    setLines(lines.map((line, i) => (i === index ? { ...line, ...patch } : line)));

  return (
    <form onSubmit={onSubmit} className="card space-y-4 p-4">
      <input type="hidden" name="lines" value={JSON.stringify(lines)} />
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor="channel">Order from</label>
          <select id="channel" name="channel" className="input" defaultValue="retail">
            <option value="retail">Retailer</option>
            <option value="shopify">Shopify (website)</option>
            <option value="manual">Other</option>
          </select>
        </div>
        <div>
          <label className="label" htmlFor="date">Date</label>
          <input id="date" name="date" type="date" defaultValue={today} className="input" />
        </div>
        <div>
          <label className="label" htmlFor="customer">Retailer or customer</label>
          <input id="customer" name="customer" className="input" placeholder="Example Store" />
        </div>
        <div>
          <label className="label" htmlFor="ref">Order or PO number</label>
          <input id="ref" name="ref" className="input" placeholder="PO 6013" />
          <p className="hint">Required for Shopify orders, so they are not counted again when Shopify syncs.</p>
        </div>
      </div>

      <fieldset>
        <legend className="label">Items shipped</legend>
        <div className="space-y-2">
          {lines.map((line, i) => (
            <div key={i} className="flex gap-2">
              <ProductSelect products={products} valueKey="sku" value={line.sku} onChange={(e) => update(i, { sku: e.target.value })} aria-label={`Item ${i + 1}`} />
              <input
                type="number"
                min={1}
                step={1}
                value={line.qty}
                onChange={(e) => update(i, { qty: Number(e.target.value) })}
                className="input num w-20 shrink-0"
                aria-label={`Quantity ${i + 1}`}
                required
              />
              {lines.length > 1 && (
                <button type="button" className="btn shrink-0" onClick={() => setLines(lines.filter((_, j) => j !== i))} aria-label={`Remove item ${i + 1}`}>
                  ×
                </button>
              )}
            </div>
          ))}
        </div>
        <button type="button" className="btn btn-small mt-2" onClick={() => setLines([...lines, { sku: "", qty: 1 }])}>
          Add another item
        </button>
        <p className="hint">Pillows are counted one by one: a carton of 4 is quantity 4.</p>
      </fieldset>

      <button className="btn btn-primary" disabled={pending}>
        Record shipment
      </button>
      <Notice result={result} />
    </form>
  );
}

export function AdjustmentForm({ products, today, kind }: { products: ProductOption[]; today: string; kind: "receipt" | "adjustment" }) {
  const [result, action, pending] = useActionState(recordAdjustment, null);
  const receiving = kind === "receipt";
  return (
    <form action={action} className="card space-y-4 p-4">
      <input type="hidden" name="kind" value={kind} />
      <div>
        <label className="label" htmlFor="productId">Item</label>
        <ProductSelect id="productId" name="productId" products={products} valueKey="id" />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor="qty">{receiving ? "Quantity received" : "Change in stock"}</label>
          <input id="qty" name="qty" type="number" step={1} min={receiving ? 1 : undefined} required className="input num" />
          {!receiving && <p className="hint">Use a minus sign to remove stock: -1 for a damaged or missing unit.</p>}
        </div>
        <div>
          <label className="label" htmlFor="date">Date</label>
          <input id="date" name="date" type="date" defaultValue={today} className="input" />
        </div>
      </div>
      <div>
        <label className="label" htmlFor="note">Note</label>
        <input id="note" name="note" className="input" placeholder={receiving ? "Container TCNU…" : "Why the count changed"} />
      </div>
      <button className="btn btn-primary" disabled={pending}>
        {receiving ? "Record received stock" : "Record correction"}
      </button>
      <Notice result={result} />
    </form>
  );
}
