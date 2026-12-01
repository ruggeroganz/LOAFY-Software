import { logout } from "@/app/actions";
import { getDb } from "@/db";
import { PageHeader } from "@/components/ui";
import { getSettings } from "@/lib/inventory";
import { shopifyConfigured } from "@/lib/shopify";
import { freightcomConfigured } from "@/lib/connect/freightcom";
import { mailConfigured } from "@/lib/services";
import { readerConfigured } from "@/lib/connect/read-order";
import { squareConfigured } from "@/lib/connect/square";
import { FulfilmentForm, ImportCostsForm, ImportForm, PushButton, SettingsForm } from "./forms";

export const metadata = { title: "Settings" };

export default async function SettingsPage() {
  const settings = await getSettings(getDb());
  const connections: [string, boolean, string][] = [
    ["Shopify", shopifyConfigured(), "Brings in website orders and sends tracking back"],
    ["Freightcom", freightcomConfigured(), "Quotes and books shipping labels"],
    ["Email", mailConfigured(), "Emails the warehouse, reads retailer orders and e-transfer notices"],
    ["Square", squareConfigured(), "Creates retailer invoices"],
    ["Assistant", readerConfigured(), "Reads pasted or emailed orders into drafts and answers questions on the Ask page"],
  ];
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <PageHeader title="Settings" />
      <SettingsForm settings={settings} />

      <FulfilmentForm settings={settings} />
      <ImportCostsForm settings={settings} />
      <PushButton publicKey={process.env.VAPID_PUBLIC_KEY ?? null} />

      <section className="card p-4 text-sm">
        <h2 className="font-semibold">Connections</h2>
        <ul className="mt-2 divide-y divide-stone-100">
          {connections.map(([name, on, purpose]) => (
            <li key={name} className="flex items-start justify-between gap-3 py-2">
              <span><span className="font-medium">{name}</span><span className="block text-xs text-stone-500">{purpose}</span></span>
              <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${on ? "bg-emerald-50 text-emerald-800" : "bg-stone-100 text-stone-600"}`}>{on ? "Connected" : "Not connected"}</span>
            </li>
          ))}
        </ul>
        <p className="mt-2 text-xs text-stone-500">Anything not connected becomes a step you do by hand. The README lists what each connection needs.</p>
      </section>

      <ImportForm />

      <form action={logout}>
        <button className="btn">Sign out</button>
      </form>
    </div>
  );
}
