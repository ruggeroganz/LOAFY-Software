import type { AppSettings } from "./inventory";

export type Address = {
  name: string;
  company?: string;
  line1: string;
  line2?: string;
  city: string;
  /** Province or state code, e.g. "BC". */
  region: string;
  postal: string;
  /** Two-letter country code. */
  country: string;
  phone?: string;
  email?: string;
};

const REQUIRED: (keyof Address)[] = ["name", "line1", "city", "region", "postal", "country"];

/** Reads a stored address, or null if it is missing or lacks something a label needs. */
export function parseAddress(json: string | null | undefined): Address | null {
  if (!json) return null;
  try {
    const value = JSON.parse(json) as Partial<Address>;
    return REQUIRED.every((k) => typeof value[k] === "string" && value[k]!.trim()) ? (value as Address) : null;
  } catch {
    return null;
  }
}

export function formatAddress(a: Address): string {
  return [a.company, a.name, a.line1, a.line2, `${a.city}, ${a.region} ${a.postal}`, a.country !== "CA" ? a.country : null, a.phone]
    .filter(Boolean)
    .join("\n");
}

export function money(cents: number): string {
  return new Intl.NumberFormat("en-CA", { style: "currency", currency: "CAD" }).format(cents / 100);
}

/**
 * What a retailer is billed for shipping: the label cost marked up, landing on
 * an uneven amount such as $90.87 rather than a round dollar figure. The cents
 * are fixed per order, so the same order always gets the same charge.
 */
export function shippingCharge(
  labelCostCents: number,
  settings: Pick<AppSettings, "shippingMarkupPercent" | "shippingMarkupMinCents">,
  orderId: number,
): number {
  const target = Math.max(labelCostCents * (1 + settings.shippingMarkupPercent / 100), labelCostCents + settings.shippingMarkupMinCents);
  // 11 to 98 cents, never ending in 0 or 5.
  let cents = 11 + ((orderId * 37 + 13) % 88);
  if (cents % 5 === 0) cents += 1;
  const charge = Math.floor(target / 100) * 100 + cents;
  return charge >= target ? charge : charge + 100;
}

export type EmailLine = { sku: string; name: string; qty: number };

/** The "order to fulfil" email for the warehouse. */
export function warehouseEmail(order: { ref: string; customer: string | null; carrier: string | null; tracking: string | null; labelUrl: string | null }, shipTo: Address | null, lines: EmailLine[], labelAttached: boolean) {
  const text = [
    "Hello,",
    "",
    "We have an order to fulfil:",
    "",
    ...lines.map((l) => `  ${l.qty} x ${l.sku}  (${l.name})`),
    "",
    shipTo ? `Ship to:\n${formatAddress(shipTo)}` : null,
    shipTo ? "" : null,
    order.carrier ? `Carrier: ${order.carrier}` : null,
    order.tracking ? `Tracking: ${order.tracking}` : null,
    labelAttached ? "The shipping label is attached." : order.labelUrl ? `Shipping label: ${order.labelUrl}` : "The shipping label will follow.",
    "",
    "Please confirm once it has been picked up.",
    "",
    "Thank you,",
    "LOAFY",
  ]
    .filter((line) => line !== null)
    .join("\n");
  return { subject: `Order to fulfill: ${order.customer ? `${order.customer} ` : ""}${order.ref}`, text };
}
