"use client";

import { useState, useTransition } from "react";
import { applyStocktakeAction, compareCountsAction, type Result } from "@/app/actions";
import { Notice } from "@/components/ui";
import type { Comparison } from "@/lib/reconcile";

export function Reconcile() {
  const [report, setReport] = useState("");
  const [note, setNote] = useState("");
  const [comparison, setComparison] = useState<Comparison | null>(null);
  const [accepted, setAccepted] = useState<Set<number>>(new Set());
  const [result, setResult] = useState<Result>(null);
  const [pending, startTransition] = useTransition();

  const compare = () =>
    startTransition(async () => {
      setResult(null);
      const found = await compareCountsAction(report);
      setComparison(found);
      setAccepted(new Set(found?.differences.map((d) => d.productId)));
      if (!found) setResult({ ok: false, message: "No counts found. Each line needs a code followed by a number." });
    });

  const apply = () =>
    startTransition(async () => {
      const chosen = comparison!.differences.filter((d) => accepted.has(d.productId));
      setResult(await applyStocktakeAction(chosen.map((d) => ({ productId: d.productId, counted: d.counted })), note));
      setComparison(null);
      setReport("");
    });

  const toggle = (id: number) => {
    const next = new Set(accepted);
    if (!next.delete(id)) next.add(id);
    setAccepted(next);
  };

  return (
    <div className="space-y-4">
      <section className="card space-y-4 p-4">
        <div>
          <label className="label" htmlFor="report">Warehouse report</label>
          <textarea
            id="report"
            rows={10}
            className="input"
            value={report}
            onChange={(e) => setReport(e.target.value)}
            placeholder={"LOAFY ORIGIANL Q\t14\nLF-L-Q-A\t7\nLF-P-4S\t238"}
          />
          <p className="hint">
            Paste the rows straight from Acumen&apos;s spreadsheet or email: their code, then the count. Old codes and cartons of 4
            are converted for you.
          </p>
        </div>
        <button className="btn btn-primary" onClick={compare} disabled={pending || !report.trim()}>
          Compare with the app
        </button>
      </section>

      {comparison && (
        <section className="card p-4">
          <h2 className="text-sm font-semibold">
            {comparison.differences.length === 0
              ? `All ${comparison.matched} items match.`
              : `${comparison.differences.length} ${comparison.differences.length === 1 ? "item differs" : "items differ"}; ${comparison.matched} match.`}
          </h2>

          {comparison.differences.length > 0 && (
            <>
              <div className="mt-3 overflow-x-auto">
                <table className="w-full">
                  <thead>
                    <tr className="border-b border-stone-100">
                      <th className="th">Accept</th>
                      <th className="th">Item</th>
                      <th className="th num">App</th>
                      <th className="th num">Warehouse</th>
                      <th className="th num">Difference</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-stone-100">
                    {comparison.differences.map((d) => (
                      <tr key={d.productId}>
                        <td className="td">
                          <input type="checkbox" className="size-4" checked={accepted.has(d.productId)} onChange={() => toggle(d.productId)} aria-label={`Accept count for ${d.name}`} />
                        </td>
                        <td className="td">
                          <span className="font-medium">{d.name}</span>
                          <div className="text-xs text-stone-500">{d.sku}</div>
                        </td>
                        <td className="td num">{d.system}</td>
                        <td className="td num">{d.counted}</td>
                        <td className={`td num font-medium ${d.difference < 0 ? "text-red-700" : "text-emerald-700"}`}>
                          {d.difference > 0 ? `+${d.difference}` : d.difference}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <div className="mt-4 flex flex-wrap items-end gap-3">
                <div className="min-w-48 flex-1">
                  <label className="label" htmlFor="note">Note for the stock history</label>
                  <input id="note" className="input" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Acumen report, 18 Nov" />
                </div>
                <button className="btn btn-primary" onClick={apply} disabled={pending || accepted.size === 0}>
                  Update {accepted.size} to the warehouse count
                </button>
              </div>
            </>
          )}

          {comparison.unknown.length > 0 && (
            <p className="mt-4 text-sm text-amber-800">
              Not recognised, so not compared: {comparison.unknown.map((u) => `${u.label} (${u.qty})`).join(", ")}
            </p>
          )}
          {comparison.missing.length > 0 && (
            <p className="mt-2 text-sm text-stone-600">
              In the app but not on the report: {comparison.missing.map((m) => `${m.name} (${m.system})`).join(", ")}
            </p>
          )}
        </section>
      )}
      <Notice result={result} />
    </div>
  );
}
