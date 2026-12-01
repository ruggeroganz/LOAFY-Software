"use client";

import { useActionState, useState } from "react";
import { createOrder, draftFromMessage } from "@/app/actions";
import { AddressFields } from "@/components/address-fields";
import { Notice } from "@/components/ui";
import { useFormAction } from "@/components/use-form-action";

export function PasteForm({ connected }: { connected: boolean }) {
  const [result, action, pending] = useActionState(draftFromMessage, null);
  return (
    <form action={action} className="card space-y-3 p-4">
      <h2 className="text-sm font-semibold">Paste an email or text message</h2>
      <textarea name="message" rows={6} className="input" style={{ fontFamily: "inherit" }} placeholder={"Hey, can I get 2 queen Luxe plush and a box of standard pillows? PO 6020. Thanks!"} disabled={!connected} />
      <p className="hint">
        {connected
          ? "The order is read for you and opened as a draft to check. Anything unclear is flagged, never guessed."
          : "Not connected yet: this needs an Anthropic API key. Enter the order below for now."}
      </p>
      <button className="btn btn-primary" disabled={pending || !connected}>{pending ? "Reading…" : "Read order"}</button>
      <Notice result={result} />
    </form>
  );
}

export function OrderForm({ products, retailers, today }: { products: { sku: string; name: string; onHand: number }[]; retailers: { id: number; name: string }[]; today: string }) {
  const [result, onSubmit, pending] = useFormAction(createOrder);
  const [lines, setLines] = useState([{ sku: "", qty: 1 }]);
  const update = (index: number, patch: Partial<(typeof lines)[number]>) => setLines(lines.map((l, i) => (i === index ? { ...l, ...patch } : l)));
  return (
    <form onSubmit={onSubmit} className="card space-y-4 p-4">
      <h2 className="text-sm font-semibold">Or enter it yourself</h2>
      <input type="hidden" name="lines" value={JSON.stringify(lines)} />
      <div className="grid gap-4 sm:grid-cols-3">
        <div>
          <label className="label" htmlFor="retailerId">Retailer</label>
          <select id="retailerId" name="retailerId" className="input" defaultValue="">
            <option value="">Not a retailer</option>
            {retailers.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
          </select>
        </div>
        <div><label className="label" htmlFor="ref">PO or order number</label><input id="ref" name="ref" className="input" /></div>
        <div><label className="label" htmlFor="date">Date</label><input id="date" name="date" type="date" defaultValue={today} className="input" /></div>
      </div>
      <fieldset>
        <legend className="label">Items</legend>
        <div className="space-y-2">
          {lines.map((line, i) => (
            <div key={i} className="flex gap-2">
              <select className="input" required value={line.sku} onChange={(e) => update(i, { sku: e.target.value })} aria-label={`Item ${i + 1}`}>
                <option value="">Choose an item…</option>
                {products.map((p) => <option key={p.sku} value={p.sku}>{p.name} ({p.sku}) · {p.onHand} on hand</option>)}
              </select>
              <input type="number" min={1} step={1} required value={line.qty} onChange={(e) => update(i, { qty: Number(e.target.value) })} className="input num w-20 shrink-0" aria-label={`Quantity ${i + 1}`} />
              {lines.length > 1 && <button type="button" className="btn shrink-0" onClick={() => setLines(lines.filter((_, j) => j !== i))} aria-label={`Remove item ${i + 1}`}>×</button>}
            </div>
          ))}
        </div>
        <button type="button" className="btn btn-small mt-2" onClick={() => setLines([...lines, { sku: "", qty: 1 }])}>Add another item</button>
      </fieldset>
      <fieldset>
        <legend className="label">Ship to</legend>
        <p className="hint mb-2">Leave blank to use the retailer&apos;s usual address.</p>
        <AddressFields />
      </fieldset>
      <button className="btn btn-primary" disabled={pending}>Create order for approval</button>
      <Notice result={result} />
    </form>
  );
}
