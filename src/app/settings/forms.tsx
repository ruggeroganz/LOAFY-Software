"use client";

import { useActionState, useState } from "react";
import { importData, saveFulfilmentSettings, saveImportSettings, savePushSubscription, saveSettings, type Result } from "@/app/actions";
import { AddressFields } from "@/components/address-fields";
import { parseAddress } from "@/lib/orders";
import { Notice } from "@/components/ui";
import { useFormAction } from "@/components/use-form-action";
import type { AppSettings } from "@/lib/inventory";

export function SettingsForm({ settings }: { settings: AppSettings }) {
  const [result, onSubmit, pending] = useFormAction(saveSettings);
  const fields = [
    { name: "leadTimeDays", label: "Lead time (days)", value: settings.leadTimeDays, hint: "From placing a supplier order to stock arriving at Acumen. Use the slow end of your range." },
    { name: "targetCoverDays", label: "Stock to hold (days of sales)", value: settings.targetCoverDays, hint: "How much stock an order should leave you with when it lands. 105 days is 3.5 months." },
    { name: "containerUnits", label: "Mattresses per container", value: settings.containerUnits, hint: "Used to show how much of a container a suggested order would fill." },
    { name: "growthPercent", label: "Expected sales growth (%)", value: Math.round(settings.growthRate * 100), hint: "How much more you expect to sell over the next year than the last. The forecast scales sales up by this." },
    { name: "orderNowPercent", label: "Order-now threshold (% of sales)", value: Math.round(settings.orderNowShare * 100), hint: "Recommend a dedicated order only when items running short make up at least this share of sales. Below it, the advice is to add them to the next shared container." },
  ];
  return (
    <form onSubmit={onSubmit} className="card space-y-4 p-4">
      <h2 className="text-sm font-semibold">Reorder rules</h2>
      <div className="grid gap-4 sm:grid-cols-2">
        {fields.map((f) => (
          <div key={f.name}>
            <label className="label" htmlFor={f.name}>{f.label}</label>
            <input id={f.name} name={f.name} type="number" step={1} min={f.name === "growthPercent" ? 0 : 1} defaultValue={f.value} required className="input num" />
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

export function FulfilmentForm({ settings }: { settings: AppSettings }) {
  const [result, onSubmit, pending] = useFormAction(saveFulfilmentSettings);
  return (
    <form onSubmit={onSubmit} className="card space-y-4 p-4">
      <h2 className="text-sm font-semibold">Fulfilment rules</h2>
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor="defaultMaxLabel">Label price limit per box ($)</label>
          <input id="defaultMaxLabel" name="defaultMaxLabel" type="number" min={1} step="0.01" defaultValue={settings.defaultMaxLabelCents / 100} required className="input num" />
          <p className="hint">At or under this, an approved order books its label. Over it, nothing is booked and you are asked. Each item can have its own limit.</p>
        </div>
        <div>
          <label className="label" htmlFor="warehouseEmail">Warehouse email</label>
          <input id="warehouseEmail" name="warehouseEmail" type="email" defaultValue={settings.warehouseEmail} className="input" />
        </div>
        <div>
          <label className="label" htmlFor="shippingMarkupPercent">Shipping markup for retailers (%)</label>
          <input id="shippingMarkupPercent" name="shippingMarkupPercent" type="number" min={0} step={1} defaultValue={settings.shippingMarkupPercent} required className="input num" />
        </div>
        <div>
          <label className="label" htmlFor="shippingMarkupMin">Minimum markup ($)</label>
          <input id="shippingMarkupMin" name="shippingMarkupMin" type="number" min={0} step="0.01" defaultValue={settings.shippingMarkupMinCents / 100} required className="input num" />
          <p className="hint">Retailers are billed the label cost plus the percentage, or plus this amount if that is more, rounded up to a dollar.</p>
        </div>
        <div>
          <label className="label" htmlFor="taxPercent">GST on invoices (%)</label>
          <input id="taxPercent" name="taxPercent" type="number" min={0} step="0.1" defaultValue={settings.taxPercent} required className="input num" />
        </div>
        <div>
          <label className="label" htmlFor="invoiceMode">New Square invoices</label>
          <select id="invoiceMode" name="invoiceMode" defaultValue={settings.invoiceMode} className="input">
            <option value="draft">Save as a draft in Square for me to send</option>
            <option value="send">Send to the retailer straight away</option>
          </select>
        </div>
        <div className="sm:col-span-2">
          <label className="label" htmlFor="pickupMode">Courier pickup</label>
          <select id="pickupMode" name="pickupMode" defaultValue={settings.pickupMode} className="input">
            <option value="schedule">Ask the carrier to collect each shipment from the warehouse</option>
            <option value="prescheduled">The warehouse already has a regular pickup: do not request one</option>
          </select>
        </div>
        <div className="sm:col-span-2">
          <label className="label" htmlFor="invoiceNote">Payment instructions printed on invoices</label>
          <textarea id="invoiceNote" name="invoiceNote" rows={3} defaultValue={settings.invoiceNote} className="input" style={{ fontFamily: "inherit" }} />
        </div>
      </div>
      <fieldset>
        <legend className="label">Warehouse address (labels ship from here)</legend>
        <AddressFields value={parseAddress(settings.shipFrom)} idPrefix="from" />
      </fieldset>
      <button className="btn btn-primary" disabled={pending}>Save</button>
      <Notice result={result} />
    </form>
  );
}

/** Turns on push notifications for the device this is opened on. */
export function PushButton({ publicKey }: { publicKey: string | null }) {
  const [result, setResult] = useState<Result>(null);
  const [busy, setBusy] = useState(false);
  const enable = async () => {
    setBusy(true);
    try {
      if (!("serviceWorker" in navigator) || !("PushManager" in window)) throw new Error("This browser cannot receive notifications. On an iPhone, add the app to your Home Screen first, then open it from there.");
      if ((await Notification.requestPermission()) !== "granted") throw new Error("Notifications were not allowed. Turn them on for this site in your browser settings.");
      const registration = await navigator.serviceWorker.register("/sw.js");
      await navigator.serviceWorker.ready;
      const subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: publicKey! });
      setResult(await savePushSubscription(JSON.stringify(subscription)));
    } catch (error) {
      setResult({ ok: false, message: error instanceof Error ? error.message : "Could not turn on notifications." });
    }
    setBusy(false);
  };
  return (
    <section className="card space-y-2 p-4 text-sm">
      <h2 className="font-semibold">Notifications</h2>
      <p className="text-stone-600">Get a notification on this device when an order arrives or needs a decision.</p>
      {publicKey ? <button className="btn" onClick={enable} disabled={busy}>Turn on for this device</button> : <p className="text-stone-600">Not set up yet: the app needs its notification keys (see the README).</p>}
      <Notice result={result} />
    </section>
  );
}

export function ImportCostsForm({ settings }: { settings: AppSettings }) {
  const [result, onSubmit, pending] = useFormAction(saveImportSettings);
  const rate = (name: keyof AppSettings & string, label: string, step = "0.1") => (
    <div>
      <label className="label" htmlFor={name}>{label}</label>
      <input id={name} name={name} type="number" min={0} step={step} defaultValue={settings[name] as number} required className="input num" />
    </div>
  );
  return (
    <form onSubmit={onSubmit} className="card space-y-4 p-4">
      <h2 className="text-sm font-semibold">Importing and the orders inbox</h2>
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
        {rate("fxRate", "C$ per US$", "0.0001")}
        {rate("dutyMattressPercent", "Mattress duty (%)")}
        {rate("dutyPillowPercent", "Pillow duty (%)")}
        {rate("dutySleepkitPercent", "Sleep Kit duty (%)")}
      </div>
      <p className="hint">Starting values for each new supplier order; you can change them on the order.</p>
      <div>
        <label className="label" htmlFor="ordersAddress">Orders email address</label>
        <input id="ordersAddress" name="ordersAddress" type="email" defaultValue={settings.ordersAddress} className="input" placeholder="orders@yourdomain.ca" />
        <p className="hint">Anything sent to this address is read as a possible order. Mail from a retailer&apos;s known address is read wherever it was sent. Other mail is never read.</p>
      </div>
      <button className="btn btn-primary" disabled={pending}>Save</button>
      <Notice result={result} />
    </form>
  );
}
