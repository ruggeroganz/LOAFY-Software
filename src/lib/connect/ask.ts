/** Answers questions about the business from a snapshot of the app's own numbers, using Claude. */
import Anthropic from "@anthropic-ai/sdk";
import type { Db } from "@/db";
import { SUPPLIER_GROUPS } from "../catalog";
import { addDays } from "../dates";
import { monthlyFinance, privateLabelDeals, salesByCustomer, taxCollected, unpaidInvoices } from "../finance";
import { summarizeGroup } from "../forecast";
import { getOverview } from "../inventory";

const dollars = (cents: number) => (cents / 100).toFixed(2);

/** Everything the assistant may draw on, as plain text. Small enough to send whole with every question. */
export async function businessSnapshot(db: Db, today: string): Promise<string> {
  const thisMonth = today.slice(0, 7);
  const start = `${Number(thisMonth.slice(0, 4)) - 2}-${thisMonth.slice(5)}`;
  const [taxes, { rows, settings }, months, customers12, customersAll, unpaid, deals] = await Promise.all([
    taxCollected(db, start),
    getOverview(db, today),
    monthlyFinance(db, start, thisMonth),
    salesByCustomer(db, addDays(today, -365)),
    salesByCustomer(db, "0000-00-00"),
    unpaidInvoices(db),
    privateLabelDeals(db),
  ]);
  const table = (header: string, lines: string[]) => `${header}\n${lines.join("\n") || "(none)"}`;

  return [
    `Today is ${today}. All money is Canadian dollars unless marked USD.`,
    `Reorder rules: lead time ${settings.leadTimeDays} days; target stock ${settings.targetCoverDays} days of sales; expected growth ${Math.round(settings.growthRate * 100)}%; an order placed today lands about ${addDays(today, settings.leadTimeDays)}.`,
    table(
      "STOCK (sku | name | supplier | on hand | incoming | sold last 90 days | sold last 12 months | runs out | last safe order date | status | suggested order qty | landed unit cost)",
      rows.map(({ product: p, forecast: f }) => [p.sku, p.name, p.supplierGroup, f.onHand, f.incoming, f.units90, f.units365, f.runOutDate ?? "n/a", f.orderByDate ?? "n/a", f.status, f.suggestedQty, p.unitCostCents === null ? "unknown" : dollars(p.unitCostCents)].join(" | ")),
    ),
    table(
      "REORDER VERDICT PER SUPPLIER (order_now = order needed; plan = add to next shared container; ok = nothing needed)",
      SUPPLIER_GROUPS.map((g) => {
        const s = summarizeGroup(rows.filter((r) => r.product.supplierGroup === g.key).map((r) => r.forecast), settings);
        return `${g.name}: ${s.verdict}; ${s.atRiskCount} of ${s.forecastCount} selling items run out before an order could land (${Math.round(s.atRiskShare * 100)}% of sales); suggested ${s.suggestedUnits} ${g.unit}; earliest run-out ${s.earliestRunOut ?? "n/a"}`;
      }),
    ),
    table(
      "MONTHLY FINANCE (month | Shopify sales | retailer sales | private-label sales | other sales | shipping billed | product cost | label cost | gross profit on own sales | orders | own orders missing an amount or cost)",
      months.map((m) => [m.month, dollars(m.shopify), dollars(m.retail), dollars(m.privateLabel), dollars(m.other), dollars(m.shippingBilled), dollars(m.productCost), dollars(m.labelCost), dollars(m.grossProfit), m.orders, m.incomplete].join(" | ")),
    ),
    "Finance notes: sales are before tax. Gross profit covers LOAFY's own products only (Shopify and retailers): sales plus shipping billed, less landed product cost and label cost. It excludes private-label sales, overheads, marketing and warehouse fees. Product cost for past orders uses the landed cost on record when the order was loaded. Label cost is only known for orders fulfilled through this app, so profit for earlier months is overstated by the labels paid then. The current month is incomplete.",
    table(
      "SALES TAX COLLECTED (month | total | breakdown). This is tax charged to customers and held for the government; credits for GST paid on imports and expenses are not tracked, so the amount actually owed is usually lower.",
      taxes.map((t) => [t.month, dollars(t.total), Object.entries(t.byName).map(([name, cents]) => `${name} ${dollars(cents)}`).join(", ")].join(" | ")),
    ),
    table("SALES BY CUSTOMER, LAST 12 MONTHS (customer | type | sales | orders)", customers12.map((c) => [c.customer, c.channel, dollars(c.revenue), c.orders].join(" | "))),
    table("SALES BY CUSTOMER, ALL TIME ON RECORD (customer | type | sales | orders)", customersAll.map((c) => [c.customer, c.channel, dollars(c.revenue), c.orders].join(" | "))),
    table("UNPAID INVOICES (invoice | customer | total incl. tax | invoice date)", unpaid.map((u) => [u.invoiceNumber, u.customer ?? "", u.totalCents === null ? "unknown" : dollars(u.totalCents), u.orderedOn].join(" | "))),
    table("PRIVATE-LABEL DEALS PLANNED IN SUPPLIER ORDERS (deal | customer | status | units | revenue | product cost | profit)", deals.map((d) => [d.title, d.customer ?? "", d.status, d.units, d.revenueCad.toFixed(2), d.costCad.toFixed(2), d.profitCad.toFixed(2)].join(" | "))),
  ].join("\n\n");
}

const INSTRUCTIONS = `You are the assistant inside LOAFY Ops, the operations app of LOAFY, a Canadian mattress company. The owner asks you questions about the business, often from a phone, and you answer from the data below, which is a fresh snapshot of the app's own records.

Answer the question first, in a sentence or two, with the figure and the period it covers. Add the working only when it helps the owner trust or check the number. Write plainly, as a capable colleague would; no headings for short answers.

Everything you say about LOAFY's numbers must come from the snapshot. When the snapshot does not hold what is needed (for example a month before the records start, an expense the app does not track, or a cost marked unknown), say what is missing rather than estimating silently. When you do estimate or project, say that it is an estimate and what it rests on. The finance notes in the snapshot describe what the profit figures leave out; mention the relevant caveat when a profit answer depends on it.

You can read the data but cannot change anything in the app. If the owner asks you to do something (approve an order, change a setting), tell them where in the app to do it.`;

export type Turn = { role: "user" | "assistant"; content: string };

export async function askBusiness(snapshot: string, conversation: Turn[], client: Pick<Anthropic, "beta"> = new Anthropic()): Promise<string> {
  const response = await client.beta.messages.create({
    model: "claude-opus-5-5",
    max_tokens: 16000,
    output_config: { effort: "medium" },
    // If the model declines the request, let the API retry it on a fallback model.
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    system: [{ type: "text", text: `${INSTRUCTIONS}\n\n<snapshot>\n${snapshot}\n</snapshot>`, cache_control: { type: "ephemeral" } }],
    messages: conversation,
  });
  if (response.stop_reason === "refusal") throw new Error("That question could not be answered. Try asking it another way.");
  const answer = response.content.filter((block) => block.type === "text").map((block) => block.text).join("\n").trim();
  if (!answer) throw new Error("No answer came back. Try again.");
  return answer;
}
