/** The arithmetic behind a supplier order: space in the container, landed cost, and the private-label deal. */

const CUBIC_INCHES_PER_CBM = 61_023.7;

/**
 * Loadable space for boxed goods. The containers measure about 33 and 76 cubic
 * metres inside; cartons never pack perfectly, so planning uses less.
 */
export const CONTAINERS = [
  { name: "20GP", cbm: 28 },
  { name: "40HQ", cbm: 68 },
] as const;

/** Box volume in cubic metres from its size in inches, or null if any side is missing. */
export function boxCbm(box: { lengthIn: number | null; widthIn: number | null; heightIn: number | null }): number | null {
  if (!box.lengthIn || !box.widthIn || !box.heightIn) return null;
  return (box.lengthIn * box.widthIn * box.heightIn) / CUBIC_INCHES_PER_CBM;
}

/** Container space one sellable unit takes; a carton's volume is shared between the units in it. */
export function unitCbm(product: { cbm?: number | null; lengthIn: number | null; widthIn: number | null; heightIn: number | null; packSize: number } | undefined): number | null {
  if (product?.cbm) return product.cbm;
  const box = product ? boxCbm(product) : null;
  return box === null ? null : box / product!.packSize;
}

export type OwnLine = { productId: number; qty: number; costUsd: number; cbm: number | null; /** This item's own duty rate; the order's rate applies when absent. */ dutyPercent?: number | null };
export type PrivateLabelLine = { name: string; qty: number; cbm: number; weightKg: number; costUsd: number; sellCad: number };

export type ContainerInputs = {
  own: OwnLine[];
  privateLabel: PrivateLabelLine[];
  capacityCbm: number;
  /** Canadian dollars per US dollar. */
  fxRate: number;
  dutyPercent: number;
  gstPercent: number;
  /** Freight and other costs LOAFY pays for its own goods, in CAD. Zero when the customer's order covers the container. */
  freightCad: number;
  otherCad: number;
};

export type ContainerPlan = {
  ownUnits: number;
  ownCbm: number;
  privateLabelUnits: number;
  privateLabelCbm: number;
  freeCbm: number;
  /** Own items with no box size, whose space cannot be counted. */
  unsizedProductIds: number[];
  /** Per own line: what each unit costs once it is in the warehouse, in CAD. */
  landed: { productId: number; unitCad: number }[];
  ownProductCad: number;
  ownDutyCad: number;
  ownLandedCad: number;
  /** Paid at the border and claimed back, so it is cash needed rather than a cost. */
  gstCad: number;
  privateLabel: { costCad: number; revenueCad: number; profitCad: number };
  /** How many more of each private-label item would fit in the free space. */
  roomFor: { name: string; units: number }[];
};

export function planContainer(input: ContainerInputs): ContainerPlan {
  const own = input.own.filter((l) => l.qty > 0);
  const pl = input.privateLabel.filter((l) => l.qty > 0);
  const ownCbm = own.reduce((sum, l) => sum + l.qty * (l.cbm ?? 0), 0);
  const privateLabelCbm = pl.reduce((sum, l) => sum + l.qty * l.cbm, 0);
  const freeCbm = input.capacityCbm - ownCbm - privateLabelCbm;

  const dutyRate = (l: OwnLine) => (l.dutyPercent ?? input.dutyPercent) / 100;
  const ownProductCad = own.reduce((sum, l) => sum + l.qty * l.costUsd * input.fxRate, 0);
  const ownDutyCad = own.reduce((sum, l) => sum + l.qty * l.costUsd * input.fxRate * dutyRate(l), 0);
  const shared = input.freightCad + input.otherCad;
  const ownUnits = own.reduce((sum, l) => sum + l.qty, 0);
  // Freight follows the space each item takes; without box sizes it is spread evenly per unit.
  const landed = own.map((l) => {
    const share = ownCbm > 0 ? (l.cbm ?? 0) / ownCbm : ownUnits > 0 ? 1 / ownUnits : 0;
    return { productId: l.productId, unitCad: l.costUsd * input.fxRate * (1 + dutyRate(l)) + shared * share };
  });

  const costCad = pl.reduce((sum, l) => sum + l.qty * l.costUsd * input.fxRate, 0);
  const revenueCad = pl.reduce((sum, l) => sum + l.qty * l.sellCad, 0);

  return {
    ownUnits,
    ownCbm,
    privateLabelUnits: pl.reduce((sum, l) => sum + l.qty, 0),
    privateLabelCbm,
    freeCbm,
    unsizedProductIds: own.filter((l) => l.cbm === null).map((l) => l.productId),
    landed,
    ownProductCad,
    ownDutyCad,
    ownLandedCad: ownProductCad + ownDutyCad + shared,
    gstCad: (ownProductCad + ownDutyCad) * (input.gstPercent / 100),
    privateLabel: { costCad, revenueCad, profitCad: revenueCad - costCad },
    roomFor: input.privateLabel.filter((l) => l.cbm > 0 && l.name).map((l) => ({ name: l.name, units: Math.max(0, Math.floor(freeCbm / l.cbm + 1e-9)) })),
  };
}

/** The cost per unit after new stock at a new cost joins what is already on the shelf. */
export function blendedUnitCost(onHand: number, currentCents: number | null, arriving: number, arrivingCents: number): number {
  if (currentCents === null || onHand <= 0) return Math.round(arrivingCents);
  return Math.round((onHand * currentCents + arriving * arrivingCents) / (onHand + arriving));
}

/** How a supplier order usually unfolds, in days after it is placed. */
export const SUPPLIER_STAGES = { depositShare: 0.3, readyAfterDays: 20, shipsAfterReadyDays: 5, transitDays: 35 } as const;

export type TimelineStage = { key: "ordered" | "ready" | "shipped" | "arrives"; label: string; date: string; reached: boolean; estimated: boolean };

/** The four milestones of a supplier order, with real dates where known and estimates otherwise. */
export function supplierTimeline(po: { orderedOn: string; shippedOn: string | null; eta: string | null; received: boolean }, today: string, addDays: (date: string, days: number) => string): TimelineStage[] {
  const usualReady = addDays(po.orderedOn, SUPPLIER_STAGES.readyAfterDays);
  // Goods that have shipped were ready by then, whatever the usual pace says.
  const ready = po.shippedOn !== null && po.shippedOn < usualReady ? po.shippedOn : usualReady;
  const shipped = po.shippedOn ?? addDays(ready, SUPPLIER_STAGES.shipsAfterReadyDays);
  const arrives = po.eta ?? addDays(shipped, SUPPLIER_STAGES.transitDays);
  return [
    { key: "ordered", label: "Ordered", date: po.orderedOn, reached: true, estimated: false },
    { key: "ready", label: "Goods ready", date: ready, reached: po.received || po.shippedOn !== null || today >= ready, estimated: true },
    { key: "shipped", label: "Shipped", date: shipped, reached: po.received || po.shippedOn !== null, estimated: po.shippedOn === null },
    { key: "arrives", label: po.received ? "Arrived" : "Arrives", date: arrives, reached: po.received, estimated: !po.received },
  ];
}
