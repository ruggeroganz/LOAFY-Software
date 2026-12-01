import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, forecastSku, summarizeGroup, type Sale } from "./forecast";
import { addDays } from "./dates";

const TODAY = "2026-12-01";
const settings = { ...DEFAULT_SETTINGS, leadTimeDays: 100, targetCoverDays: 100, growthRate: 0 };

/** One unit sold every `everyDays` days across the past year. */
function steadySales(everyDays: number): Sale[] {
  const sales: Sale[] = [];
  for (let age = 0; age < 365; age += everyDays) sales.push({ date: addDays(TODAY, -age), qty: 1 });
  return sales;
}

describe("forecastSku", () => {
  it("projects the run-out date from a steady sales rate", () => {
    // 73 sales over the year = 0.2 a day, so 30 on hand lasts 150 days.
    const f = forecastSku({ onHand: 30, sales: steadySales(5) }, settings, TODAY);
    expect(f.units365).toBe(73);
    expect(f.dailyRate).toBeCloseTo(0.2, 2);
    expect(f.coverDays).toBe(150);
    expect(f.runOutDate).toBe("2027-04-30");
    expect(f.orderByDate).toBe("2027-01-20");
    // Will not run out, but needs 200 days of stock (lead time + target) = 40 units and has 30.
    expect(f.status).toBe("soon");
    expect(f.suggestedQty).toBe(10);
  });

  it("flags stock that runs out before a new order could land", () => {
    const f = forecastSku({ onHand: 10, sales: steadySales(5) }, settings, TODAY);
    expect(f.coverDays).toBe(50);
    expect(f.status).toBe("late");
  });

  it("is healthy only with more than lead time plus target stock", () => {
    expect(forecastSku({ onHand: 39, sales: steadySales(5) }, settings, TODAY)).toMatchObject({ status: "soon", suggestedQty: 1 });
    expect(forecastSku({ onHand: 41, sales: steadySales(5) }, settings, TODAY)).toMatchObject({ status: "ok", suggestedQty: 0 });
  });

  it("counts stock already on order", () => {
    const f = forecastSku({ onHand: 10, incoming: 30, sales: steadySales(5) }, settings, TODAY);
    expect(f.status).toBe("ok");
    expect(f.suggestedQty).toBe(0);
  });

  it("weights the last 90 days more heavily than the rest of the year", () => {
    const recent = [{ date: addDays(TODAY, -10), qty: 18 }];
    const old = [{ date: addDays(TODAY, -200), qty: 18 }];
    const fast = forecastSku({ onHand: 50, sales: recent }, settings, TODAY);
    const slow = forecastSku({ onHand: 50, sales: old }, settings, TODAY);
    expect(fast.dailyRate).toBeGreaterThan(slow.dailyRate * 5);
  });

  it("never suggests reordering an item that barely sells, even at zero stock", () => {
    const f = forecastSku({ onHand: 0, sales: [{ date: addDays(TODAY, -30), qty: 2 }] }, settings, TODAY);
    expect(f.status).toBe("slow");
    expect(f.suggestedQty).toBe(0);
  });

  it("ignores sales older than a year and sales dated in the future", () => {
    const sales = [
      { date: addDays(TODAY, -400), qty: 50 },
      { date: addDays(TODAY, 5), qty: 50 },
    ];
    expect(forecastSku({ onHand: 5, sales }, settings, TODAY).units365).toBe(0);
  });

  it("rounds the suggestion up to whole cartons", () => {
    const f = forecastSku({ onHand: 30, sales: steadySales(5), packSize: 4 }, settings, TODAY);
    expect(f.suggestedQty).toBe(12);
  });

  it("plans for growth by scaling the sales rate up", () => {
    const growing = forecastSku({ onHand: 30, sales: steadySales(5) }, { ...settings, growthRate: 0.5 }, TODAY);
    expect(growing.dailyRate).toBeCloseTo(0.3, 2);
    // 73 sales a year is a hair over 0.2 a day, so the rounded figures land just past the round numbers.
    expect(growing.coverDays).toBe(99);
    expect(growing.suggestedQty).toBe(31);
  });

  it("reports an item with nothing on hand as out", () => {
    expect(forecastSku({ onHand: 0, sales: steadySales(5) }, settings, TODAY).status).toBe("out");
  });
});

describe("summarizeGroup", () => {
  const bestSeller = (onHand: number) => forecastSku({ onHand, sales: steadySales(2) }, settings, TODAY);
  const minor = (onHand: number) => forecastSku({ onHand, sales: steadySales(30) }, settings, TODAY);
  const dead = forecastSku({ onHand: 0, sales: [] }, settings, TODAY);

  it("is ok when everything has cover", () => {
    expect(summarizeGroup([bestSeller(200), minor(20)], settings).verdict).toBe("ok");
  });

  it("does not call for an order when only a minor seller is short", () => {
    const summary = summarizeGroup([bestSeller(200), minor(0), dead], settings);
    expect(summary.verdict).toBe("plan");
    expect(summary.atRiskCount).toBe(1);
    expect(summary.atRiskShare).toBeLessThan(0.1);
  });

  it("calls for an order when a best seller is short", () => {
    const summary = summarizeGroup([bestSeller(20), minor(20)], settings);
    expect(summary.verdict).toBe("order_now");
    // 183 sales a year is fractionally over 0.5 a day, so 20 units last 39 full days.
    expect(summary.earliestRunOut).toBe(addDays(TODAY, 39));
  });

  it("ignores items that are out of stock but do not sell", () => {
    expect(summarizeGroup([bestSeller(200), dead], settings).verdict).toBe("ok");
  });
});
