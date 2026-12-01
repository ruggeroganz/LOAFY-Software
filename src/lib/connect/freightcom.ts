/**
 * Freightcom label booking.
 *
 * Freightcom's own API documentation could not be reached while this was
 * written, so the request shapes below come from other companies' published
 * integrations. Check each call against the official docs and the sandbox
 * before trusting it with real labels.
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
    destination: { ...party(to), signature_requirement: "not-required" },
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
  errors?: unknown;
  shipment?: { id: string; primary_tracking_number?: string; tracking_url?: string; labels?: { format: string; size?: string; url: string }[] };
};

export function freightcom(pollMs = POLL_MS): NonNullable<Services["carrier"]> {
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
        const methods = await call<{ id: string }[]>("GET", "/finance/payment-methods");
        paymentMethod = methods[0]?.id;
        if (!paymentMethod) throw new Error("Freightcom has no payment method on file");
      }
      const { id } = await call<{ id: string }>("POST", "/shipment", {
        // The reference doubles as the idempotency key, so a retry cannot buy a second label.
        unique_id: reference,
        payment_method_id: paymentMethod,
        service_id: rate.serviceId,
        details: shipmentDetails(from, to, packages, localDate()),
      });
      for (let attempt = 0; attempt < POLL_TRIES; attempt++) {
        const result = await call<ShipmentResponse>("GET", `/shipment/${id}`);
        const shipment = result.shipment;
        if (!result.errors && shipment?.primary_tracking_number) {
          const labels = shipment.labels ?? [];
          const label = labels.find((l) => l.format === "pdf") ?? labels[0];
          return {
            shipmentId: shipment.id,
            carrier: `${rate.carrier} ${rate.service}`,
            tracking: shipment.primary_tracking_number,
            trackingUrl: shipment.tracking_url ?? null,
            labelUrl: label?.url ?? null,
            costCents: rate.totalCents,
          };
        }
        await sleep(pollMs);
      }
      throw new Error(`Freightcom shipment ${id} was created but its label is not ready. Check Freightcom before retrying.`);
    },
  };
}
