import { addDays, daysBetween } from "./dates";

export type ForecastSettings = {
  /** Days from placing a supplier order to stock landing in the warehouse. */
  leadTimeDays: number;
  /** How much stock to hold once an order lands, in days of sales. */
  targetCoverDays: number;
  /** How many units fit in the container used for mattress orders. */
  containerUnits: number;
  /** Share of sales that must be at risk before a dedicated order is recommended. */
  orderNowShare: number;
  /** Expected sales growth over the coming year, as a fraction: 0.2 plans for 20% more than history. */
  growthRate: number;
};

export const DEFAULT_SETTINGS: ForecastSettings = {
  leadTimeDays: 100,
  targetCoverDays: 105,
  containerUnits: 375,
  orderNowShare: 0.4,
  growthRate: 0.2,
};

const HISTORY_DAYS = 365;
const RECENT_DAYS = 90;
const RECENT_WEIGHT = 0.6;
/** Below this many units a year, sales are too thin to forecast. */
const MIN_UNITS_TO_FORECAST = 3;

export type Sale = { date: string; qty: number };

/**
 * slow: too few sales to forecast, never triggers a reorder.
 * out: nothing on hand.
 * late: will run out before an order placed today could arrive.
 * soon: will not run out, but an order landing today's lead time from now would
 *       find less than the target stock left. Include it in the next order.
 */
export type SkuStatus = "ok" | "soon" | "late" | "out" | "slow";

export type SkuForecast = {
  onHand: number;
  incoming: number;
  units90: number;
  units365: number;
  /** Expected sales per day: weighted toward the last 90 days, then scaled up for growth. */
  dailyRate: number;
  /** Days until on-hand plus incoming stock is gone; null when nothing is selling. */
  coverDays: number | null;
  runOutDate: string | null;
  /** Last day an order can be placed and still land before running out. */
  orderByDate: string | null;
  status: SkuStatus;
  suggestedQty: number;
};

export function forecastSku(
  input: { onHand: number; incoming?: number; sales: Sale[]; packSize?: number; reorder?: boolean },
  settings: ForecastSettings,
  today: string,
): SkuForecast {
  const incoming = input.incoming ?? 0;
  let units90 = 0;
  let units365 = 0;
  for (const sale of input.sales) {
    const age = daysBetween(sale.date, today);
    if (age < 0 || age >= HISTORY_DAYS) continue;
    units365 += sale.qty;
    if (age < RECENT_DAYS) units90 += sale.qty;
  }

  const base = { onHand: input.onHand, incoming, units90, units365 };
  if (input.reorder === false || units365 < MIN_UNITS_TO_FORECAST) {
    return { ...base, dailyRate: 0, coverDays: null, runOutDate: null, orderByDate: null, status: "slow", suggestedQty: 0 };
  }

  const historical = RECENT_WEIGHT * (units90 / RECENT_DAYS) + (1 - RECENT_WEIGHT) * (units365 / HISTORY_DAYS);
  const dailyRate = historical * (1 + settings.growthRate);
  const available = Math.max(0, input.onHand + incoming);
  const coverDays = Math.floor(available / dailyRate);

  let status: SkuStatus = "ok";
  if (available === 0) status = "out";
  else if (coverDays < settings.leadTimeDays) status = "late";
  else if (coverDays < settings.leadTimeDays + settings.targetCoverDays) status = "soon";

  const wanted = dailyRate * (settings.leadTimeDays + settings.targetCoverDays) - available;
  const pack = input.packSize ?? 1;
  const suggestedQty = wanted > 0 ? Math.ceil(wanted / pack) * pack : 0;

  return {
    ...base,
    dailyRate,
    coverDays,
    runOutDate: addDays(today, coverDays),
    orderByDate: addDays(today, coverDays - settings.leadTimeDays),
    status,
    suggestedQty,
  };
}

/**
 * order_now: enough of the business is at risk to justify an order on its own.
 * plan: some items are short, but not enough to order for; add them to the next
 *       shared container.
 */
export type GroupVerdict = "ok" | "plan" | "order_now";

export type GroupSummary = {
  verdict: GroupVerdict;
  /** Share of forecast sales coming from items that will run out before a new order lands. */
  atRiskShare: number;
  atRiskCount: number;
  forecastCount: number;
  suggestedUnits: number;
  earliestRunOut: string | null;
};

/** Judges a whole supplier's range together, so one empty slow seller never triggers an order. */
export function summarizeGroup(forecasts: SkuForecast[], settings: ForecastSettings): GroupSummary {
  const live = forecasts.filter((f) => f.status !== "slow");
  const atRisk = live.filter((f) => f.status === "late" || f.status === "out");
  const totalRate = live.reduce((sum, f) => sum + f.dailyRate, 0);
  const atRiskRate = atRisk.reduce((sum, f) => sum + f.dailyRate, 0);
  const atRiskShare = totalRate > 0 ? atRiskRate / totalRate : 0;
  const runOuts = atRisk.map((f) => f.runOutDate).filter((d): d is string => d !== null).sort();

  let verdict: GroupVerdict = "ok";
  if (atRisk.length > 0) verdict = atRiskShare >= settings.orderNowShare ? "order_now" : "plan";

  return {
    verdict,
    atRiskShare,
    atRiskCount: atRisk.length,
    forecastCount: live.length,
    suggestedUnits: live.reduce((sum, f) => sum + f.suggestedQty, 0),
    earliestRunOut: runOuts[0] ?? null,
  };
}
