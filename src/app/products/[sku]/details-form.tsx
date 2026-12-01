"use client";

import { saveProductDetails } from "@/app/actions";
import { Notice } from "@/components/ui";
import { useFormAction } from "@/components/use-form-action";

type Values = { id: number; packSize: number; costUsdCents: number | null; unitCostCents: number | null; wholesaleCents: number | null; maxLabelCents: number | null; maxLabelSingleCents: number | null; cbm: number | null; weightLb: number | null; lengthIn: number | null; widthIn: number | null; heightIn: number | null };

export function DetailsForm({ product, defaultLimit }: { product: Values; defaultLimit: string }) {
  const [result, onSubmit, pending] = useFormAction(saveProductDetails);
  const number = (name: string, label: string, value: number | null, step = "1") => (
    <div>
      <label className="label" htmlFor={name}>{label}</label>
      <input id={name} name={name} type="number" min={0} step={step} defaultValue={value ?? ""} className="input num" />
    </div>
  );
  const dollars = (cents: number | null) => (cents === null ? null : cents / 100);
  return (
    <form onSubmit={onSubmit} className="card mb-4 space-y-3 p-4">
      <h2 className="text-sm font-semibold">Cost, pricing and box</h2>
      <input type="hidden" name="id" value={product.id} />
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        {number("costUsd", "Supplier price (US$)", dollars(product.costUsdCents), "0.01")}
        {number("unitCost", "Landed cost ($)", dollars(product.unitCostCents), "0.01")}
        {number("wholesale", "Wholesale price ($)", dollars(product.wholesaleCents), "0.01")}
        {number("maxLabel", "Label limit ($)", dollars(product.maxLabelCents), "0.01")}
        {product.packSize > 1 && number("maxLabelSingle", "Label limit, 1 unit ($)", dollars(product.maxLabelSingleCents), "0.01")}
        {number("cbm", "Container space (m³)", product.cbm, "0.001")}
        {number("weightLb", "Box weight (lb)", product.weightLb)}
        {number("lengthIn", "Length (in)", product.lengthIn)}
        {number("widthIn", "Width (in)", product.widthIn)}
        {number("heightIn", "Height (in)", product.heightIn)}
      </div>
      <p className="hint">
        Landed cost is what a unit costs once it is in the warehouse (supplier price, duty and freight). Receiving a supplier order
        updates it. The label limit is the most one box may cost to ship before the app stops and asks you. Blank uses the default of {defaultLimit}.
        {" "}The box size is also used to work out container space.{product.packSize > 1 && ` It is for a carton of ${product.packSize}.`}
      </p>
      <button className="btn" disabled={pending}>Save</button>
      <Notice result={result} />
    </form>
  );
}
