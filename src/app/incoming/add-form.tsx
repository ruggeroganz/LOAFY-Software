"use client";

import { useActionState } from "react";
import { addInbound } from "@/app/actions";
import { Notice } from "@/components/ui";

export function AddInboundForm() {
  const [result, action, pending] = useActionState(addInbound, null);
  return (
    <form action={action} className="card space-y-4 p-4">
      <h2 className="text-sm font-semibold">Quick add</h2>
      <p className="hint">For stock already ordered that you do not need to plan here.</p>
      <div>
        <label className="label" htmlFor="lines">Items ordered</label>
        <textarea id="lines" name="lines" rows={6} required className="input" placeholder={"LF-L-Q-A 20\nLF-E-Q 30\nLF-P-S 400"} />
        <p className="hint">One item per line: the SKU, then the quantity. Pillows are counted one by one.</p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor="eta">Expected arrival</label>
          <input id="eta" name="eta" type="date" className="input" />
        </div>
        <div>
          <label className="label" htmlFor="note">Note</label>
          <input id="note" name="note" className="input" placeholder="Container or PO number" />
        </div>
      </div>
      <button className="btn btn-primary" disabled={pending}>
        Add to incoming
      </button>
      <Notice result={result} />
    </form>
  );
}
