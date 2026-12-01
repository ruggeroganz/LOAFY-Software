import type { Db } from "@/db";
import { freightcom, freightcomConfigured } from "./connect/freightcom";
import { gmailConfigured, gmailMailer } from "./connect/google";
import { squareConfigured, squareInvoicer } from "./connect/square";
import type { Services } from "./fulfil";
import { notify } from "./notify";
import { shopifyConfigured, shopifyStorefront } from "./shopify";

/** The live connections fulfilment can use, built from whatever credentials are set. */
export function liveServices(db: Db): Services {
  return {
    carrier: freightcomConfigured() ? freightcom() : undefined,
    mailer: gmailConfigured() ? gmailMailer : undefined,
    invoicer: squareConfigured() ? squareInvoicer : undefined,
    storefront: shopifyConfigured() ? shopifyStorefront : undefined,
    fetchLabel: async (url) => {
      const res = await fetch(url);
      if (!res.ok) throw new Error(`Label download failed (HTTP ${res.status})`);
      return new Uint8Array(await res.arrayBuffer());
    },
    notify: (title, body, orderId) => notify(db, title, body, orderId),
  };
}
