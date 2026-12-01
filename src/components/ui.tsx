import type { ReactNode } from "react";
import { formatDate } from "@/lib/dates";
import type { SkuStatus } from "@/lib/forecast";

export function PageHeader({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="mb-6">
      <h1 className="text-2xl font-semibold tracking-tight">{title}</h1>
      {children && <p className="mt-1 max-w-2xl text-sm text-stone-600">{children}</p>}
    </div>
  );
}

const STATUS: Record<SkuStatus, { label: string; className: string }> = {
  ok: { label: "Healthy", className: "bg-emerald-50 text-emerald-800" },
  soon: { label: "Top up", className: "bg-amber-50 text-amber-800" },
  late: { label: "Will run short", className: "bg-red-50 text-red-800" },
  out: { label: "Out of stock", className: "bg-red-100 text-red-900" },
  slow: { label: "Slow seller", className: "bg-stone-100 text-stone-600" },
};

export function StatusChip({ status, reorder = true }: { status: SkuStatus; reorder?: boolean }) {
  const { label, className } = reorder ? STATUS[status] : { label: "Not reordered", className: STATUS.slow.className };
  return <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-medium ${className}`}>{label}</span>;
}

/** A run-out date, or "2+ years" when it is too far off to mean anything. */
export function RunOut({ date, days }: { date: string | null; days: number | null }) {
  if (date === null || days === null) return <span className="text-stone-400">n/a</span>;
  if (days > 730) return <>2+ years</>;
  return (
    <>
      {formatDate(date)}
      <div className="text-xs text-stone-500">{days} days</div>
    </>
  );
}

/** A result line under a form: green for done, red for a problem. */
export function Notice({ result }: { result: { ok: boolean; message: string } | null }) {
  if (!result) return null;
  return (
    <p role="status" className={`mt-3 rounded-lg px-3 py-2 text-sm ${result.ok ? "bg-emerald-50 text-emerald-900" : "bg-red-50 text-red-900"}`}>
      {result.message}
    </p>
  );
}

const ORDER_STATUS: Record<string, { label: string; className: string }> = {
  pending: { label: "Waiting for approval", className: "bg-amber-50 text-amber-800" },
  attention: { label: "Needs a decision", className: "bg-red-50 text-red-800" },
  standby: { label: "On standby", className: "bg-stone-100 text-stone-700" },
  fulfilled: { label: "Fulfilled", className: "bg-emerald-50 text-emerald-800" },
  cancelled: { label: "Cancelled", className: "bg-stone-100 text-stone-500" },
};

export function OrderStatus({ status }: { status: string }) {
  const { label, className } = ORDER_STATUS[status] ?? { label: status, className: "bg-stone-100 text-stone-600" };
  return <span className={`inline-block rounded-full px-2 py-0.5 text-xs font-medium ${className}`}>{label}</span>;
}
