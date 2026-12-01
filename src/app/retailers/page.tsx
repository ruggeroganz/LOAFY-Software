import Link from "next/link";
import { getDb } from "@/db";
import { retailers } from "@/db/schema";
import { PageHeader } from "@/components/ui";
import { parseAddress } from "@/lib/orders";
import { RetailerForm } from "./form";

export const metadata = { title: "Retailers" };

export default async function RetailersPage() {
  const all = await getDb().select().from(retailers).orderBy(retailers.name);
  return (
    <div className="mx-auto max-w-3xl">
      <Link href="/orders" className="text-sm text-stone-500 hover:underline">← Orders</Link>
      <PageHeader title="Retailers">Who you invoice, their payment terms, and where their orders usually ship.</PageHeader>
      <div className="space-y-3">
        {all.map((r) => (
          <details key={r.id} className="card p-4">
            <summary className="cursor-pointer text-sm font-semibold">
              {r.name} <span className="font-normal text-stone-500">· {r.termsDays} days{!r.squareCustomerId && " · no Square customer yet"}</span>
            </summary>
            <div className="mt-4"><RetailerForm retailer={{ ...r, address: parseAddress(r.address) }} /></div>
          </details>
        ))}
        <details className="card p-4" open={all.length === 0}>
          <summary className="cursor-pointer text-sm font-semibold text-brand">Add a retailer</summary>
          <div className="mt-4"><RetailerForm /></div>
        </details>
      </div>
    </div>
  );
}
