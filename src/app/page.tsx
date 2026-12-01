import Link from "next/link";
import { getDb } from "@/db";
import { PageHeader, RunOut, StatusChip } from "@/components/ui";
import { SUPPLIER_GROUPS } from "@/lib/catalog";
import { addDays, formatDate, localDate } from "@/lib/dates";
import { summarizeGroup, type ForecastSettings, type GroupSummary } from "@/lib/forecast";
import { getOverview, type OverviewRow } from "@/lib/inventory";

const VERDICT = {
  order_now: { title: "Order now", className: "border-red-200 bg-red-50" },
  plan: { title: "Add to the next container", className: "border-amber-200 bg-amber-50" },
  ok: { title: "No order needed", className: "border-emerald-200 bg-emerald-50" },
};

function VerdictCard({ name, unit, summary, settings, landing }: { name: string; unit: string; summary: GroupSummary; settings: ForecastSettings; landing: string }) {
  const verdict = VERDICT[summary.verdict];
  const share = Math.round(summary.atRiskShare * 100);
  const containerShare = Math.round((summary.suggestedUnits / settings.containerUnits) * 100);
  return (
    <section className={`rounded-xl border p-4 ${verdict.className}`}>
      <p className="text-xs font-medium text-stone-600">{name}</p>
      <h2 className="mt-0.5 text-lg font-semibold">{verdict.title}</h2>
      <p className="mt-2 text-sm text-stone-700">
        {summary.verdict === "ok" ? (
          <>Every item that sells has stock beyond the {settings.leadTimeDays}-day lead time.</>
        ) : (
          <>
            {summary.atRiskCount} of {summary.forecastCount} selling items will run out before an order placed today could land
            ({formatDate(landing)}). They are {share}% of sales
            {summary.verdict === "plan" ? ", which is not enough to justify an order on its own." : "."}
          </>
        )}
      </p>
      {summary.suggestedUnits > 0 && (
        <p className="mt-2 text-sm font-medium">
          {summary.verdict === "ok" ? "Top-up to reach target stock" : "Suggested order"}: {summary.suggestedUnits} {unit}
          {unit === "mattresses" && <span className="font-normal text-stone-600"> (about {containerShare}% of a container)</span>}
        </p>
      )}
    </section>
  );
}

function FamilyTable({ family, rows }: { family: string; rows: OverviewRow[] }) {
  const showIncoming = rows.some((r) => r.forecast.incoming > 0);
  return (
    <section className="card overflow-hidden">
      <h2 className="border-b border-stone-200 px-3 py-2.5 text-sm font-semibold">{family}</h2>
      <div className="overflow-x-auto">
        <table className="w-full">
          <thead>
            <tr className="border-b border-stone-100">
              <th className="th">Item</th>
              <th className="th num">On hand</th>
              {showIncoming && <th className="th num">Incoming</th>}
              <th className="th num hidden sm:table-cell">Sold 90d</th>
              <th className="th num hidden sm:table-cell">Sold 12m</th>
              <th className="th">Runs out</th>
              <th className="th hidden md:table-cell">Order by</th>
              <th className="th hidden sm:table-cell">Status</th>
              <th className="th num">Suggest</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-stone-100">
            {rows.map(({ product, forecast: f }) => (
              <tr key={product.id}>
                <td className="td">
                  <Link href={`/products/${product.sku}`} className="font-medium hover:underline">
                    {product.name}
                  </Link>
                  <div className="text-xs text-stone-500">{product.sku}</div>
                  <div className="mt-1 sm:hidden">
                    <StatusChip status={f.status} reorder={product.reorder} />
                  </div>
                </td>
                <td className="td num font-medium">{f.onHand}</td>
                {showIncoming && <td className="td num text-stone-600">{f.incoming || ""}</td>}
                <td className="td num hidden text-stone-600 sm:table-cell">{f.units90}</td>
                <td className="td num hidden text-stone-600 sm:table-cell">{f.units365}</td>
                <td className="td text-stone-700">
                  <RunOut date={f.runOutDate} days={f.coverDays} />
                </td>
                <td className="td hidden text-stone-700 md:table-cell">
                  {f.orderByDate && f.coverDays! <= 730 ? formatDate(f.orderByDate) : <span className="text-stone-400">n/a</span>}
                </td>
                <td className="td hidden sm:table-cell">
                  <StatusChip status={f.status} reorder={product.reorder} />
                </td>
                <td className="td num font-medium">{f.suggestedQty || ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

export default async function StockPage() {
  const today = localDate();
  const { rows, settings } = await getOverview(getDb(), today);
  const hasStock = rows.some((r) => r.forecast.onHand !== 0);
  const group = (name: string) => rows.filter((r) => r.product.supplierGroup === name).map((r) => r.forecast);
  const families = [...new Set(rows.map((r) => r.product.family))];
  const landing = addDays(today, settings.leadTimeDays);
  const value = rows.reduce((sum, r) => sum + r.forecast.onHand * (r.product.unitCostCents ?? 0), 0);

  return (
    <>
      <PageHeader title="Stock">
        Stock on hand at Acumen and when each item runs out at its recent sales rate{settings.growthRate > 0 && <>, plus {Math.round(settings.growthRate * 100)}% expected growth</>}. An order placed today lands around{" "}
        {formatDate(landing)}.
      </PageHeader>

      {!hasStock && (
        <div className="card mb-6 p-4 text-sm">
          No stock has been loaded yet. Go to <Link href="/settings" className="font-medium underline">Settings</Link> and load your
          starting-data file.
        </div>
      )}

      <div className="mb-6 grid gap-3 md:grid-cols-3">
        {SUPPLIER_GROUPS.map((g) => (
          <VerdictCard key={g.key} name={g.name} unit={g.unit} summary={summarizeGroup(group(g.key), settings)} settings={settings} landing={landing} />
        ))}
      </div>

      <div className="space-y-4">
        {families.map((family) => (
          <FamilyTable key={family} family={family} rows={rows.filter((r) => r.product.family === family)} />
        ))}
      </div>

      <p className="mt-4 text-sm">
        <Link href="/reconcile" className="font-medium text-brand underline">Check these numbers against a warehouse report</Link>
      </p>

      {value > 0 && (
        <p className="mt-2 text-sm text-stone-600">
          Stock value at cost: {new Intl.NumberFormat("en-CA", { style: "currency", currency: "CAD", maximumFractionDigits: 0 }).format(value / 100)}{" "}
          (items without a cost entered are not counted).
        </p>
      )}
    </>
  );
}
