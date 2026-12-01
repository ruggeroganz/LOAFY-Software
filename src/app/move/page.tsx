import Link from "next/link";
import { getDb } from "@/db";
import { PageHeader } from "@/components/ui";
import { localDate } from "@/lib/dates";
import { getOverview } from "@/lib/inventory";
import { AdjustmentForm, ShipmentForm } from "./forms";

const TABS = [
  { kind: "ship", label: "Shipped an order" },
  { kind: "receipt", label: "Received stock" },
  { kind: "adjustment", label: "Correction" },
] as const;

export const metadata = { title: "Record stock change" };

export default async function MovePage({ searchParams }: { searchParams: Promise<{ kind?: string }> }) {
  const requested = (await searchParams).kind;
  const kind = TABS.find((t) => t.kind === requested)?.kind ?? "ship";
  const today = localDate();
  const { rows } = await getOverview(getDb(), today);
  const products = rows.map((r) => ({ id: r.product.id, sku: r.product.sku, name: r.product.name, onHand: r.forecast.onHand }));

  return (
    <div className="mx-auto max-w-2xl">
      <PageHeader title="Record stock change">
        Shopify orders are recorded automatically once Shopify is connected. Use this for retailer orders, deliveries and corrections.
      </PageHeader>
      <div className="mb-4 flex gap-1 rounded-lg bg-stone-200/60 p-1">
        {TABS.map((tab) => (
          <Link
            key={tab.kind}
            href={`/move?kind=${tab.kind}`}
            aria-current={tab.kind === kind ? "page" : undefined}
            className="flex-1 rounded-md px-2 py-1.5 text-center text-sm text-stone-600 aria-[current]:bg-white aria-[current]:font-medium aria-[current]:text-ink aria-[current]:shadow-sm"
          >
            {tab.label}
          </Link>
        ))}
      </div>
      {kind === "ship" ? <ShipmentForm products={products} today={today} /> : <AdjustmentForm key={kind} products={products} today={today} kind={kind} />}
    </div>
  );
}
