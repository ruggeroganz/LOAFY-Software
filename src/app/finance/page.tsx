import Link from "next/link";
import { getDb } from "@/db";
import { PageHeader } from "@/components/ui";
import { addDays, formatDate, localDate } from "@/lib/dates";
import { monthlyFinance, privateLabelDeals, salesByCustomer, unpaidInvoices, type MonthFinance } from "@/lib/finance";
import { getOverview } from "@/lib/inventory";
import { money } from "@/lib/orders";

export const metadata = { title: "Finance" };

const whole = (cents: number) => new Intl.NumberFormat("en-CA", { style: "currency", currency: "CAD", maximumFractionDigits: 0 }).format(cents / 100);
const monthName = (month: string) => new Date(`${month}-01T00:00:00Z`).toLocaleString("en-CA", { month: "short", year: "numeric", timeZone: "UTC" });

function sum(rows: MonthFinance[]): MonthFinance {
  const total: MonthFinance = { month: "", shopify: 0, retail: 0, privateLabel: 0, other: 0, shippingBilled: 0, productCost: 0, labelCost: 0, grossProfit: 0, orders: 0, incomplete: 0 };
  for (const row of rows) for (const key of Object.keys(total) as (keyof MonthFinance)[]) if (key !== "month") (total[key] as number) += row[key] as number;
  return total;
}

function Tile({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="card p-4">
      <p className="text-xs text-stone-500">{label}</p>
      <p className="mt-1 text-2xl font-semibold tabular-nums">{value}</p>
      {note && <p className="mt-1 text-xs text-stone-500">{note}</p>}
    </div>
  );
}

export default async function FinancePage() {
  const db = getDb();
  const today = localDate();
  const thisMonth = today.slice(0, 7);
  const [y, m] = thisMonth.split("-").map(Number);
  const from = m === 12 ? `${y}-01` : `${y - 1}-${String(m + 1).padStart(2, "0")}`;
  const [months, customers, unpaid, deals, { rows }] = await Promise.all([
    monthlyFinance(db, from, thisMonth),
    salesByCustomer(db, addDays(today, -365)),
    unpaidInvoices(db),
    privateLabelDeals(db),
    getOverview(db, today),
  ]);
  const year = sum(months);
  const ownSales = year.shopify + year.retail;
  const stockValue = rows.reduce((total, r) => total + r.forecast.onHand * (r.product.unitCostCents ?? 0), 0);
  const owed = unpaid.reduce((total, u) => total + (u.totalCents ?? 0), 0);
  const peak = Math.max(1, ...months.map((row) => row.shopify + row.retail));

  return (
    <>
      <PageHeader title="Finance">Sales and gross profit on LOAFY&apos;s own products over the last 12 months, before tax. This is a management view, not a set of accounts.</PageHeader>

      <div className="mb-4 grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Tile label="Own sales, 12 months" value={whole(ownSales)} note={`Shopify ${whole(year.shopify)} · retailers ${whole(year.retail)}`} />
        <Tile label="Gross profit, 12 months" value={whole(year.grossProfit)} note={ownSales > 0 ? `${Math.round((year.grossProfit / (ownSales + year.shippingBilled)) * 100)}% of sales and shipping billed` : undefined} />
        <Tile label="Private-label sales, 12 months" value={whole(year.privateLabel)} />
        <Tile label="Owed to you" value={whole(owed)} note={`${unpaid.length} unpaid ${unpaid.length === 1 ? "invoice" : "invoices"} · stock at cost ${whole(stockValue)}`} />
      </div>

      <section className="card mb-4 p-4">
        <h2 className="text-sm font-semibold">Own sales per month</h2>
        <div className="mt-4 flex h-36 items-end gap-1.5">
          {months.map((row) => (
            <div key={row.month} className="flex h-full flex-1 flex-col items-center justify-end gap-1" title={`${monthName(row.month)}: ${whole(row.shopify + row.retail)}`}>
              <span className="hidden text-[11px] text-stone-600 tabular-nums sm:block">{Math.round((row.shopify + row.retail) / 100000) > 0 ? `${((row.shopify + row.retail) / 100000).toFixed(1)}k` : ""}</span>
              <div className="w-full rounded-t bg-brand" style={{ height: `${((row.shopify + row.retail) / peak) * 75}%`, minHeight: row.shopify + row.retail > 0 ? 2 : 0 }} />
              <span className="text-[11px] text-stone-500">{monthName(row.month).slice(0, 3)}</span>
            </div>
          ))}
        </div>
      </section>

      <section className="card mb-4 overflow-hidden">
        <h2 className="border-b border-stone-200 px-3 py-2.5 text-sm font-semibold">Month by month</h2>
        <div className="overflow-x-auto">
          <table className="w-full">
            <thead>
              <tr className="border-b border-stone-100">
                <th className="th">Month</th><th className="th num">Shopify</th><th className="th num">Retailers</th><th className="th num">Shipping billed</th><th className="th num">Product cost</th><th className="th num">Labels</th><th className="th num">Gross profit</th><th className="th num">Private label</th><th className="th num">Other</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-stone-100">
              {[...months].reverse().map((row) => (
                <tr key={row.month}>
                  <td className="td">{monthName(row.month)}{row.month === thisMonth && <span className="text-stone-500"> (so far)</span>}</td>
                  <td className="td num">{whole(row.shopify)}</td><td className="td num">{whole(row.retail)}</td><td className="td num text-stone-600">{whole(row.shippingBilled)}</td>
                  <td className="td num text-stone-600">{whole(row.productCost)}</td><td className="td num text-stone-600">{whole(row.labelCost)}</td>
                  <td className="td num font-medium">{whole(row.grossProfit)}{row.incomplete > 0 && <span className="text-amber-700" title={`${row.incomplete} orders have no sale amount or cost on record`}> *</span>}</td>
                  <td className="td num text-stone-600">{whole(row.privateLabel)}</td><td className="td num text-stone-600">{whole(row.other)}</td>
                </tr>
              ))}
              <tr className="bg-stone-50 font-medium">
                <td className="td">12 months</td><td className="td num">{whole(year.shopify)}</td><td className="td num">{whole(year.retail)}</td><td className="td num">{whole(year.shippingBilled)}</td><td className="td num">{whole(year.productCost)}</td><td className="td num">{whole(year.labelCost)}</td><td className="td num">{whole(year.grossProfit)}</td><td className="td num">{whole(year.privateLabel)}</td><td className="td num">{whole(year.other)}</td>
              </tr>
            </tbody>
          </table>
        </div>
        <p className="border-t border-stone-100 p-3 text-xs text-stone-500">
          Gross profit is own sales plus shipping billed, less landed product cost and label cost. It leaves out private-label deals, warehouse fees, marketing and other overheads.
          Label cost is only known for orders fulfilled through this app, so earlier months are overstated by the labels paid then. * marks months with orders missing a sale amount or cost.
        </p>
      </section>

      <div className="grid items-start gap-4 lg:grid-cols-2">
        <section className="card overflow-hidden">
          <h2 className="border-b border-stone-200 px-3 py-2.5 text-sm font-semibold">Unpaid invoices ({whole(owed)})</h2>
          {unpaid.length === 0 ? <p className="p-3 text-sm text-stone-500">Everything is paid.</p> : (
            <ul className="divide-y divide-stone-100">
              {unpaid.map((u) => (
                <li key={u.orderId}>
                  <Link href={`/orders/${u.orderId}`} className="flex justify-between gap-3 p-3 text-sm hover:bg-stone-50">
                    <span><span className="font-medium">{u.customer}</span><span className="block text-xs text-stone-500">{u.invoiceNumber} · {formatDate(u.orderedOn)}</span></span>
                    <span className="font-medium tabular-nums">{u.totalCents === null ? "" : money(u.totalCents)}</span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>

        <section className="card overflow-hidden">
          <h2 className="border-b border-stone-200 px-3 py-2.5 text-sm font-semibold">Sales by customer, 12 months</h2>
          <ul className="divide-y divide-stone-100">
            {customers.filter((c) => c.revenue > 0).slice(0, 12).map((c) => (
              <li key={`${c.channel}-${c.customer}`} className="flex justify-between gap-3 p-3 text-sm">
                <span><span className="font-medium">{c.customer}</span><span className="block text-xs text-stone-500">{c.channel} · {c.orders} {c.orders === 1 ? "order" : "orders"}</span></span>
                <span className="font-medium tabular-nums">{whole(c.revenue)}</span>
              </li>
            ))}
          </ul>
        </section>

        {deals.length > 0 && (
          <section className="card overflow-hidden lg:col-span-2">
            <h2 className="border-b border-stone-200 px-3 py-2.5 text-sm font-semibold">Private-label deals</h2>
            <ul className="divide-y divide-stone-100">
              {deals.map((d) => (
                <li key={d.id}>
                  <Link href={`/incoming/${d.id}`} className="flex flex-wrap justify-between gap-3 p-3 text-sm hover:bg-stone-50">
                    <span><span className="font-medium">{d.customer ?? d.title}</span><span className="block text-xs text-stone-500">{d.title} · {d.units} units · {d.status}</span></span>
                    <span className="text-right tabular-nums">{whole(d.profitCad * 100)} profit<span className="block text-xs text-stone-500">{whole(d.revenueCad * 100)} sold, {whole(d.costCad * 100)} cost</span></span>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </>
  );
}
