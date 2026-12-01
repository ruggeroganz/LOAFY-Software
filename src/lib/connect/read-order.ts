/** Turns a retailer's email or text message into a draft order, using Claude. */
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { z } from "zod";

export function readerConfigured(): boolean {
  return Boolean(process.env.ANTHROPIC_API_KEY || process.env.ANTHROPIC_AUTH_TOKEN);
}

const text = z.string().nullable();

const ReadOrder = z.object({
  isOrder: z.boolean().describe("True only if the message asks LOAFY to supply specific products."),
  retailer: text.describe("The retailer's name exactly as it appears in the known retailers list, or null if none matches."),
  reference: text.describe("The retailer's own PO or order number, if the message gives one."),
  lines: z.array(
    z.object({
      sku: z.string().describe("A SKU copied exactly from the catalogue."),
      qty: z.number().int().describe("Units ordered. Pillows are counted singly: one carton or box of pillows is 4."),
      wording: z.string().describe("The words in the message this line was read from."),
    }),
  ),
  shipTo: z
    .object({ name: text, company: text, line1: text, line2: text, city: text, region: text, postal: text, country: text, phone: text })
    .nullable()
    .describe("Where to ship, if the message says. Region and country as two-letter codes. Null to use the retailer's usual address."),
  unclear: z.array(z.string()).describe("Anything a person must check: items that match no SKU, missing sizes or firmness, ambiguous quantities."),
});

export type ReadOrderResult = z.infer<typeof ReadOrder>;

const INSTRUCTIONS = `You read messages sent to LOAFY, a Canadian mattress company, and turn retailer orders into structured data. A person reviews every order you read before anything ships, so your job is to be accurate and to flag doubt, not to guess.

Retailers write informally: "need 2 queen luxe plush and a king element", "same as last time plus a box of pillows". Match each requested item to one SKU in the catalogue below. Luxe mattresses come in Medium-Plush (A) and Medium-Firm (B); if a Luxe is requested without a firmness, or any mattress without a size, do not pick one: leave that item out of the lines and describe it under "unclear". Do the same for anything that matches no catalogue item.

Some retailers have LOAFY ship straight to their own customer. When the message gives a delivery name and address, put it in shipTo. Otherwise leave shipTo null.

If the message is not an order (a question, a payment notice, a newsletter), set isOrder to false and leave the lines empty.`;

export async function readOrder(
  message: string,
  context: { catalogue: { sku: string; name: string }[]; retailers: string[] },
  client: Pick<Anthropic, "beta"> = new Anthropic(),
): Promise<ReadOrderResult> {
  const response = await client.beta.messages.parse({
    model: "claude-opus-5-5",
    max_tokens: 16000,
    output_config: { effort: "medium", format: betaZodOutputFormat(ReadOrder) },
    // If the model declines the request, let the API retry it on a fallback model.
    betas: ["server-side-fallback-2026-07-01"],
    fallbacks: "default",
    system: [
      {
        type: "text",
        text: `${INSTRUCTIONS}\n\n<catalogue>\n${context.catalogue.map((p) => `${p.sku}: ${p.name}`).join("\n")}\n</catalogue>\n\n<known_retailers>\n${context.retailers.join("\n")}\n</known_retailers>`,
        cache_control: { type: "ephemeral" },
      },
    ],
    messages: [{ role: "user", content: `<message>\n${message}\n</message>` }],
  });
  if (response.stop_reason === "refusal" || !response.parsed_output) {
    throw new Error("The message could not be read automatically. Enter the order by hand.");
  }
  const known = new Set(context.catalogue.map((p) => p.sku));
  const result = response.parsed_output;
  // Never let a made-up SKU through: move it to the list a person checks.
  const invented = result.lines.filter((l) => !known.has(l.sku) || l.qty <= 0);
  return {
    ...result,
    lines: result.lines.filter((l) => known.has(l.sku) && l.qty > 0),
    unclear: [...result.unclear, ...invented.map((l) => `Could not match "${l.wording}" to a product.`)],
  };
}
