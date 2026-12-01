/** Mirrors current stock into a Google Sheet tab, through a Google service account. */
import { createSign } from "node:crypto";
import type { OverviewRow } from "../inventory";

const TAB = "LOAFY Ops";

export function sheetConfigured(): boolean {
  const env = process.env;
  return Boolean(env.GOOGLE_SHEET_ID && env.GOOGLE_SERVICE_ACCOUNT_EMAIL && env.GOOGLE_SERVICE_ACCOUNT_KEY);
}

const b64 = (value: string | Buffer) => Buffer.from(value).toString("base64url");

/** A signed request for a short-lived token, as Google's service-account flow expects. */
export function serviceAccountAssertion(email: string, privateKey: string, nowSeconds: number): string {
  const unsigned = `${b64(JSON.stringify({ alg: "RS256", typ: "JWT" }))}.${b64(
    JSON.stringify({ iss: email, scope: "https://www.googleapis.com/auth/spreadsheets", aud: "https://oauth2.googleapis.com/token", iat: nowSeconds, exp: nowSeconds + 3600 }),
  )}`;
  return `${unsigned}.${b64(createSign("RSA-SHA256").update(unsigned).sign(privateKey))}`;
}

export function stockRows(rows: OverviewRow[], updatedAt: string): (string | number)[][] {
  return [
    ["SKU", "Item", "On hand", "Incoming", "Sold 90d", "Sold 12m", "Runs out", "Updated"],
    ...rows.map(({ product, forecast: f }) => [product.sku, product.name, f.onHand, f.incoming, f.units90, f.units365, f.runOutDate ?? "", updatedAt]),
  ];
}

/** Rewrites the "LOAFY Ops" tab with current stock. The tab must already exist and be shared with the service account. */
export async function syncStockSheet(rows: OverviewRow[], updatedAt: string): Promise<void> {
  const key = process.env.GOOGLE_SERVICE_ACCOUNT_KEY!.replace(/\\n/g, "\n");
  const tokenRes = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({
      grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
      assertion: serviceAccountAssertion(process.env.GOOGLE_SERVICE_ACCOUNT_EMAIL!, key, Math.floor(Date.now() / 1000)),
    }),
  });
  if (!tokenRes.ok) throw new Error(`Google service account sign-in failed (HTTP ${tokenRes.status})`);
  const { access_token } = (await tokenRes.json()) as { access_token: string };

  const range = encodeURIComponent(`${TAB}!A1`);
  const res = await fetch(`https://sheets.googleapis.com/v4/spreadsheets/${process.env.GOOGLE_SHEET_ID}/values/${range}?valueInputOption=RAW`, {
    method: "PUT",
    headers: { Authorization: `Bearer ${access_token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ values: stockRows(rows, updatedAt) }),
  });
  if (!res.ok) throw new Error(`Updating the stock sheet failed (HTTP ${res.status}): ${(await res.text()).slice(0, 200)}`);
}
