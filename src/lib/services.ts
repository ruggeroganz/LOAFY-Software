import type { Db } from "@/db";
import { freightcom, freightcomConfigured } from "./connect/freightcom";
import { gmailConfigured, gmailMailer, recentGmailEmails, type InboxEmail } from "./connect/google";
import { microsoftConfigured, microsoftMailer, recentMicrosoftEmails } from "./connect/microsoft";
import { recordExternalPayment, squareConfigured as squareReady } from "./connect/square";
import type { InboxHooks } from "./inbox";
import { squareConfigured, squareInvoicer } from "./connect/square";
import type { Services } from "./fulfil";
import { notify } from "./notify";
import { shopifyConfigured, shopifyStorefront } from "./shopify";

/** The live connections fulfilment can use, built from whatever credentials are set. */
export function liveServices(db: Db): Services {
  return {
    carrier: freightcomConfigured() ? freightcom() : undefined,
    mailer: microsoftConfigured() ? microsoftMailer : gmailConfigured() ? gmailMailer : undefined,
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

export function mailConfigured(): boolean {
  return microsoftConfigured() || gmailConfigured();
}

/** Reads the connected mailbox: Microsoft 365 if set up, otherwise Gmail. */
export function inboxFetcher(): () => Promise<InboxEmail[]> {
  return microsoftConfigured() ? () => recentMicrosoftEmails() : () => recentGmailEmails();
}

/** What happens when the inbox turns up an order or a payment. */
export function inboxHooks(db: Db): InboxHooks {
  return {
    onNewOrder: (orderId, from) => notify(db, "New retailer order", `From ${from}. Waiting for your approval.`, orderId),
    async onPayment(payment, match) {
      if (match.outcome === "unmatched") return notify(db, "E-transfer not matched", match.reason);
      let squareNote = "";
      if (match.squareOrderId && squareReady()) {
        try {
          await recordExternalPayment(match.squareOrderId, payment.amountCents);
        } catch {
          squareNote = " Square could not be updated: mark it paid there too.";
        }
      }
      await notify(db, "Invoice paid", `Invoice ${match.invoiceNumber ?? ""} was paid by e-transfer and is marked paid.${squareNote}`, match.orderId);
    },
  };
}
