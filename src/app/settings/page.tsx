import { logout } from "@/app/actions";
import { getDb } from "@/db";
import { PageHeader } from "@/components/ui";
import { formatDate } from "@/lib/dates";
import { getSettings } from "@/lib/inventory";
import { shopifyConfigured } from "@/lib/shopify";
import { ImportForm, SettingsForm } from "./forms";

export const metadata = { title: "Settings" };

export default async function SettingsPage() {
  const settings = await getSettings(getDb());
  return (
    <div className="mx-auto max-w-3xl space-y-4">
      <PageHeader title="Settings" />
      <SettingsForm settings={settings} />

      <section className="card space-y-2 p-4 text-sm">
        <h2 className="font-semibold">Shopify</h2>
        {shopifyConfigured() ? (
          <p className="text-stone-600">
            Connected. New orders reduce stock automatically
            {settings.trackingStart && <> for orders from {formatDate(settings.trackingStart)} onward</>}.
          </p>
        ) : (
          <p className="text-stone-600">
            Not connected. Add <code>SHOPIFY_STORE_DOMAIN</code> and either <code>SHOPIFY_ADMIN_TOKEN</code> or{" "}
            <code>SHOPIFY_CLIENT_ID</code> with <code>SHOPIFY_CLIENT_SECRET</code> in the hosting settings. The README has the steps.
          </p>
        )}
      </section>

      <ImportForm />

      <form action={logout}>
        <button className="btn">Sign out</button>
      </form>
    </div>
  );
}
