"use client";

import { useActionState } from "react";
import { importData, saveSettings } from "@/app/actions";
import { Notice } from "@/components/ui";
import type { AppSettings } from "@/lib/inventory";

export function SettingsForm({ settings }: { settings: AppSettings }) {
  const [result, action, pending] = useActionState(saveSettings, null);
  const fields = [
    { name: "leadTimeDays", label: "Lead time (days)", value: settings.leadTimeDays, hint: "From placing a supplier order to stock arriving at Acumen. Use the slow end of your range." },
    { name: "targetCoverDays", label: "Stock to hold (days of sales)", value: settings.targetCoverDays, hint: "How much stock an order should leave you with when it lands. 105 days is 3.5 months." },
    { name: "containerUnits", label: "Mattresses per container", value: settings.containerUnits, hint: "Used to show how much of a container a suggested order would fill." },
    { name: "orderNowPercent", label: "Order-now threshold (% of sales)", value: Math.round(settings.orderNowShare * 100), hint: "Recommend a dedicated order only when items running short make up at least this share of sales. Below it, the advice is to add them to the next shared container." },
  ];
  return (
    <form action={action} className="card space-y-4 p-4">
      <h2 className="text-sm font-semibold">Reorder rules</h2>
      <div className="grid gap-4 sm:grid-cols-2">
        {fields.map((f) => (
          <div key={f.name}>
            <label className="label" htmlFor={f.name}>{f.label}</label>
            <input id={f.name} name={f.name} type="number" step={1} min={1} defaultValue={f.value} required className="input num" />
            <p className="hint">{f.hint}</p>
          </div>
        ))}
      </div>
      <button className="btn btn-primary" disabled={pending}>
        Save
      </button>
      <Notice result={result} />
    </form>
  );
}

export function ImportForm() {
  const [result, action, pending] = useActionState(importData, null);
  return (
    <form action={action} className="card space-y-3 p-4">
      <h2 className="text-sm font-semibold">Starting data</h2>
      <p className="text-sm text-stone-600">
        Load the starting-data file with opening stock, unit costs and past sales. Loading it again is safe: items that already have
        stock history and orders already recorded are left alone.
      </p>
      <input name="file" type="file" accept="application/json,.json" required className="block text-sm" />
      <button className="btn" disabled={pending}>
        {pending ? "Loading…" : "Load file"}
      </button>
      <Notice result={result} />
    </form>
  );
}
