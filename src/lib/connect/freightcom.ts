/**
 * Freightcom label booking, written against their Customer API specification
 * (version 2.11.0). Rates and bookings are asynchronous: the first call returns
 * an id, and the result is polled for.
 */
import type { Booked, Package, Rate, Services } from "../fulfil";
import { localDate } from "../dates";
import type { Address } from "../orders";

const PRODUCTION = "https://external-api.freightcom.com";
const POLL_MS = 1000;
const POLL_TRIES = 30;

export function freightcomConfigured(): boolean {
  return Boolean(process.env.FREIGHTCOM_API_KEY);
}

async function call<T>(method: string, path: string, body?: unknown): Promise<T> {
  const res = await fetch(`${process.env.FREIGHTCOM_API_URL ?? PRODUCTION}${path}`, {
    method,
    headers: { Authorization: process.env.FREIGHTCOM_API_KEY!, "Content-Type": "application/json" },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`Freightcom ${method} ${path} failed (HTTP ${res.status}): ${text.slice(0, 300)}`);
  return (text ? JSON.parse(text) : {}) as T;
}

const party = (a: Address) => ({
  name: a.company || a.name,
  address: { address_line_1: a.line1, address_line_2: a.line2 ?? "", city: a.city, region: a.region, country: a.country, postal_code: a.postal },
  residential: !a.company,
  contact_name: a.name,
  phone_number: { number: a.phone ?? "" },
  email_addresses: a.email ? [a.email] : [],
});

export function shipmentDetails(from: Address, to: Address, packages: Package[], shipDate: string) {
  const [year, month, day] = shipDate.split("-").map(Number);
  return {
    origin: party(from),
    // The API requires delivery hours; these are ordinary business hours.
    destination: { ...party(to), ready_at: { hour: 9, minute: 0 }, ready_until: { hour: 17, minute: 0 }, signature_requirement: "not-required" },
    expected_ship_date: { year, month, day },
    packaging_type: "package",
    packaging_properties: {
      packages: packages.map((p) => ({
        measurements: {
          weight: { unit: "lb", value: p.weightLb },
          cuboid: { unit: "in", l: p.lengthIn, w: p.widthIn, h: p.heightIn },
        },
        description: p.description,
      })),
    },
  };
}

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

type RateResponse = {
  status?: { done?: boolean };
  rates?: { service_id: string; carrier_name: string; service_name: string; total: { value: string }; transit_time_days?: number }[];
};
type ShipmentResponse = {
  shipment?: {
    id: string;
    state?: string;
    primary_tracking_number?: string;
    tracking_url?: string;
    labels?: { format: string; size?: string; url: string }[];
    rate?: { total?: { value: string } };
  };
};

export type PickupMode = "schedule" | "prescheduled";

/**
 * How the carrier collects the parcel. "prescheduled" means the warehouse
 * already has a standing pickup, so none is requested. "schedule" asks the
 * carrier to come on the ship date during the warehouse's hours.
 */
export function pickupDetails(mode: PickupMode, from: Address, shipDate: string) {
  if (mode === "prescheduled") return { pre_scheduled_pickup: true };
  const [year, month, day] = shipDate.split("-").map(Number);
  return {
    pre_scheduled_pickup: false,
    date: { year, month, day },
    ready_at: { hour: 10, minute: 0 },
    ready_until: { hour: 16, minute: 0 },
    pickup_location: "Shipping dock",
    contact_name: from.name,
    contact_phone_number: { number: from.phone ?? "" },
  };
}

export function freightcom(pickup: PickupMode = "schedule", pollMs = POLL_MS): NonNullable<Services["carrier"]> {
  return {
    async quote(from, to, packages): Promise<Rate[]> {
      const { request_id } = await call<{ request_id: string }>("POST", "/rate", { details: shipmentDetails(from, to, packages, localDate()) });
      for (let attempt = 0; attempt < POLL_TRIES; attempt++) {
        const result = await call<RateResponse>("GET", `/rate/${request_id}`);
        if (result.status?.done) {
          // Freightcom sends money as a string of cents.
          return (result.rates ?? []).map((r) => ({
            serviceId: r.service_id,
            carrier: r.carrier_name,
            service: r.service_name,
            totalCents: Number(r.total.value),
            transitDays: r.transit_time_days ?? null,
          }));
        }
        await sleep(pollMs);
      }
      throw new Error("Freightcom did not return rates in time");
    },

    async book(from, to, packages, rate, reference): Promise<Booked> {
      let paymentMethod = process.env.FREIGHTCOM_PAYMENT_METHOD_ID;
      if (!paymentMethod) {
        const methods = await call<{ id: string; type: string }[]>("GET", "/finance/payment-methods");
        // With prepaid shipping switched on, cards are listed but cannot pay for a shipment.
        paymentMethod = (methods.find((m) => m.type === "prepaid") ?? methods.find((m) => m.type === "net-terms") ?? methods[0])?.id;
        if (!paymentMethod) throw new Error("Freightcom has no payment method on file");
      }
      const { id } = await call<{ id: string }>("POST", "/shipment", {
        // Freightcom returns the existing shipment for a repeated unique_id, so a retry cannot buy a second label.
        unique_id: reference,
        payment_method_id: paymentMethod,
        service_id: rate.serviceId,
        details: shipmentDetails(from, to, packages, localDate()),
        pickup_details: pickupDetails(pickup, from, localDate()),
      });
      for (let attempt = 0; attempt < POLL_TRIES; attempt++) {
        const result = await call<ShipmentResponse>("GET", `/shipment/${id}`);
        const shipment = result.shipment;
        if (shipment?.state === "cancelled" || shipment?.state === "exception") {
          throw new Error(`Freightcom could not book shipment ${id} (state: ${shipment.state}). Check Freightcom before retrying.`);
        }
        if (shipment?.primary_tracking_number) {
          const labels = shipment.labels ?? [];
          const label = labels.find((l) => l.format === "pdf") ?? labels[0];
          return {
            shipmentId: shipment.id,
            carrier: `${rate.carrier} ${rate.service}`,
            tracking: shipment.primary_tracking_number,
            trackingUrl: shipment.tracking_url ?? null,
            labelUrl: label?.url ?? null,
            // What Freightcom actually charged, if it reports it; otherwise the quoted rate.
            costCents: shipment.rate?.total?.value ? Number(shipment.rate.total.value) : rate.totalCents,
          };
        }
        await sleep(pollMs);
      }
      throw new Error(`Freightcom shipment ${id} was created but its label is not ready. Check Freightcom before retrying.`);
    },
  };
}
