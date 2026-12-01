"use client";

import { saveRetailer } from "@/app/actions";
import { AddressFields } from "@/components/address-fields";
import { Notice } from "@/components/ui";
import { useFormAction } from "@/components/use-form-action";
import type { Address } from "@/lib/orders";

export type RetailerValues = { id: number; name: string; emails: string; termsDays: number; squareCustomerId: string | null; address: Address | null };

export function RetailerForm({ retailer }: { retailer?: RetailerValues }) {
  const [result, onSubmit, pending] = useFormAction(saveRetailer);
  const key = retailer?.id ?? "new";
  return (
    <form onSubmit={onSubmit} className="space-y-3">
      {retailer && <input type="hidden" name="id" value={retailer.id} />}
      <div className="grid gap-3 sm:grid-cols-2">
        <div><label className="label" htmlFor={`name-${key}`}>Name</label><input id={`name-${key}`} name="name" defaultValue={retailer?.name} required className="input" /></div>
        <div><label className="label" htmlFor={`terms-${key}`}>Payment terms (days)</label><input id={`terms-${key}`} name="termsDays" type="number" min={0} defaultValue={retailer?.termsDays ?? 14} className="input num" /></div>
        <div>
          <label className="label" htmlFor={`emails-${key}`}>Emails they order from</label>
          <input id={`emails-${key}`} name="emails" defaultValue={retailer?.emails} className="input" placeholder="orders@store.com, owner@store.com" />
          <p className="hint">Emails from these addresses are read as possible orders.</p>
        </div>
        <div>
          <label className="label" htmlFor={`square-${key}`}>Square customer ID</label>
          <input id={`square-${key}`} name="squareCustomerId" defaultValue={retailer?.squareCustomerId ?? ""} className="input" />
          <p className="hint">Needed to create their invoices automatically.</p>
        </div>
      </div>
      <p className="label">Usual ship-to address</p>
      <AddressFields value={retailer?.address} idPrefix={`r${key}`} />
      <button className="btn btn-primary" disabled={pending}>{retailer ? "Save" : "Add retailer"}</button>
      <Notice result={result} />
    </form>
  );
}
