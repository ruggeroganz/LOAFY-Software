import { describe, expect, it } from "vitest";
import { blendedUnitCost, boxCbm, planContainer, supplierTimeline, unitCbm, type ContainerInputs } from "./container";
import { addDays } from "./dates";

const base: ContainerInputs = {
  own: [
    { productId: 1, qty: 60, costUsd: 150, cbm: 0.2 },
    { productId: 2, qty: 20, costUsd: 200, cbm: 0.25 },
  ],
  privateLabel: [{ name: "12in Queen", qty: 200, cbm: 0.22, weightKg: 30, costUsd: 100, sellCad: 190 }],
  capacityCbm: 65,
  fxRate: 1.4,
  dutyPercent: 8.5,
  gstPercent: 5,
  freightCad: 1700,
  otherCad: 0,
};

describe("boxCbm", () => {
  it("converts a box in inches to cubic metres", () => {
    expect(boxCbm({ lengthIn: 44, widthIn: 17, heightIn: 17 })).toBeCloseTo(0.2084, 3);
    expect(boxCbm({ lengthIn: 44, widthIn: null, heightIn: 17 })).toBeNull();
  });
});

describe("planContainer", () => {
  it("adds up the space both orders take and what is left", () => {
    const plan = planContainer(base);
    expect(plan.ownUnits).toBe(80);
    expect(plan.ownCbm).toBeCloseTo(17);
    expect(plan.privateLabelCbm).toBeCloseTo(44);
    expect(plan.freeCbm).toBeCloseTo(4);
    expect(plan.roomFor).toEqual([{ name: "12in Queen", units: 18 }]);
  });

  it("uses an item's own duty rate over the order's", () => {
    const plan = planContainer({ ...base, freightCad: 0, own: [{ productId: 1, qty: 10, costUsd: 100, cbm: 0.2 }, { productId: 2, qty: 10, costUsd: 100, cbm: 0.2, dutyPercent: 14 }] });
    expect(plan.landed.map((l) => l.unitCad)).toEqual([expect.closeTo(151.9), expect.closeTo(159.6)]);
    expect(plan.ownDutyCad).toBeCloseTo(119 + 196);
  });

  it("goes negative when the container is over-filled, and offers no extra units", () => {
    const plan = planContainer({ ...base, capacityCbm: 27 });
    expect(plan.freeCbm).toBeCloseTo(-34);
    expect(plan.roomFor[0].units).toBe(0);
  });

  it("lands each unit at purchase price plus duty plus its share of freight by volume", () => {
    const plan = planContainer(base);
    // 150 USD x 1.4 = 210; duty 8.5% = 17.85; freight 1700 x (0.2 / 17) = 20.
    expect(plan.landed[0].unitCad).toBeCloseTo(247.85);
    // 200 USD x 1.4 = 280; duty 23.80; freight 1700 x (0.25 / 17) = 25.
    expect(plan.landed[1].unitCad).toBeCloseTo(328.8);
    expect(plan.ownProductCad).toBeCloseTo(18200);
    expect(plan.ownDutyCad).toBeCloseTo(1547);
    expect(plan.ownLandedCad).toBeCloseTo(21447);
    // The per-unit figures account for the whole bill.
    expect(60 * plan.landed[0].unitCad + 20 * plan.landed[1].unitCad).toBeCloseTo(plan.ownLandedCad);
    expect(plan.gstCad).toBeCloseTo(987.35);
  });

  it("lands at purchase price plus duty when the customer's order covers the freight", () => {
    expect(planContainer({ ...base, freightCad: 0 }).landed[0].unitCad).toBeCloseTo(227.85);
  });

  it("works out the private-label deal", () => {
    expect(planContainer(base).privateLabel).toEqual({ costCad: 28000, revenueCad: 38000, profitCad: 10000 });
  });

  it("spreads freight evenly and reports the item when a box size is missing", () => {
    const plan = planContainer({ ...base, own: [{ productId: 1, qty: 10, costUsd: 100, cbm: null }], privateLabel: [], dutyPercent: 0, freightCad: 500 });
    expect(plan.unsizedProductIds).toEqual([1]);
    expect(plan.landed[0].unitCad).toBeCloseTo(190);
  });
});

describe("blendedUnitCost", () => {
  it("averages old and new stock by quantity", () => {
    expect(blendedUnitCost(10, 20000, 30, 24000)).toBe(23000);
  });
  it("takes the new cost when nothing is on the shelf or the old cost is unknown", () => {
    expect(blendedUnitCost(0, 20000, 30, 24000)).toBe(24000);
    expect(blendedUnitCost(10, null, 30, 24000)).toBe(24000);
  });
});

describe("unitCbm", () => {
  it("prefers the stated volume, and otherwise shares a carton between its units", () => {
    expect(unitCbm({ cbm: 0.208, lengthIn: 44, widthIn: 17, heightIn: 17, packSize: 1 })).toBe(0.208);
    expect(unitCbm({ cbm: null, lengthIn: 24, widthIn: 16, heightIn: 8, packSize: 4 })).toBeCloseTo(0.0126, 3);
    expect(unitCbm({ cbm: null, lengthIn: null, widthIn: null, heightIn: null, packSize: 1 })).toBeNull();
  });
});

describe("supplierTimeline", () => {
  const order = { orderedOn: "2026-12-01", shippedOn: null, eta: null, received: false };
  const stages = (po: typeof order | object, today: string) => supplierTimeline({ ...order, ...po }, today, addDays).map((s) => [s.key, s.date, s.reached]);

  it("estimates ready at 20 days, shipping 5 days later and arrival 35 days after that", () => {
    expect(stages({}, "2026-12-05")).toEqual([["ordered", "2026-12-01", true], ["ready", "2026-12-21", false], ["shipped", "2026-12-26", false], ["arrives", "2027-01-30", false]]);
  });

  it("moves on by date for production, but waits to be told about shipping", () => {
    expect(stages({}, "2027-01-15").map((s) => s[2])).toEqual([true, true, false, false]);
  });

  it("re-times arrival from the real ship date, and honours a stated arrival date", () => {
    expect(stages({ shippedOn: "2027-01-04" }, "2027-01-05")[3]).toEqual(["arrives", "2027-02-08", false]);
    expect(stages({ shippedOn: "2027-01-04", eta: "2027-02-20" }, "2027-01-05")[3][1]).toBe("2027-02-20");
  });

  it("never shows goods becoming ready after they shipped", () => {
    expect(stages({ shippedOn: "2026-12-10" }, "2026-12-10").slice(1, 3)).toEqual([["ready", "2026-12-10", true], ["shipped", "2026-12-10", true]]);
  });
});
