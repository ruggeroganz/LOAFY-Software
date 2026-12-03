/**
 * Runs the Freightcom connector against whichever API the environment points
 * at, to confirm it works end to end. Use it with the test API only:
 *
 *   FREIGHTCOM_API_URL=https://customer-external-api.ssd-test.freightcom.com \
 *   FREIGHTCOM_API_KEY=... npx tsx scripts/freightcom-check.ts [book [reference]]
 *
 * Without "book" it only asks for rates. With "book" it also books the cheapest
 * rate, then books the same reference again to show no second shipment is made.
 */
import { freightcom } from "../src/lib/connect/freightcom";

const from = { name: "Warehouse Dock", company: "Test Warehouse", line1: "7167 Progress Way", city: "Delta", region: "BC", postal: "V4G 1K8", country: "CA", phone: "6045550100" };
const to = { name: "Sam Buyer", line1: "200 8 Ave SW", city: "Calgary", region: "AB", postal: "T2P 1B5", country: "CA", phone: "4035550100" };
const boxes = [{ description: "Boxed mattress", weightLb: 95, lengthIn: 44, widthIn: 17, heightIn: 17 }];

async function main() {
  if (!process.env.FREIGHTCOM_API_URL?.includes("test")) throw new Error("Point FREIGHTCOM_API_URL at the test API first; this script books shipments.");
  const carrier = freightcom("schedule");
  const started = Date.now();
  const rates = (await carrier.quote(from, to, boxes)).sort((a, b) => a.totalCents - b.totalCents);
  console.log(`quote: ${rates.length} rates in ${((Date.now() - started) / 1000).toFixed(1)}s`);
  for (const r of rates.slice(0, 6)) console.log(`  $${(r.totalCents / 100).toFixed(2)}  ${r.carrier} / ${r.service}  (${r.transitDays ?? "?"} days)`);
  if (process.argv[2] !== "book" || rates.length === 0) return;

  const reference = `LOAFY-TEST-${process.argv[3] ?? Date.now()}`;
  const booked = await carrier.book(from, to, boxes, rates[0], reference);
  console.log("booked:", { ...booked, labelUrl: booked.labelUrl ? "(label link returned)" : null });
  const again = await carrier.book(from, to, boxes, rates[0], reference);
  console.log("same reference again gives the same shipment:", again.shipmentId === booked.shipmentId);
}

main().catch((error) => {
  console.error("FAILED:", error.message);
  process.exit(1);
});
