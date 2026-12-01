# LOAFY Ops

Stock, orders and reorder planning for LOAFY. A web app that installs on a phone or laptop home screen.

This repository holds code only. Stock counts, costs, retailer names and sales history live in the
database and are loaded from a private file that is never committed (`data/private/` is git-ignored).

## What it does

**Stock**
- **One SKU list.** Every product has one official code (`src/lib/catalog.ts`). Old warehouse codes,
  spreadsheet typos and Shopify titles are aliases that resolve to it.
- **Stock ledger.** Stock on hand is the sum of dated movements. Nothing is overwritten.
- **Reorder forecast.** Sales rate per item (weighted to the last 90 days, scaled by expected growth),
  run-out date, last safe order date and a suggested quantity. Each supplier's range is judged as a
  whole, so a slow seller at zero never triggers an order by itself.
- **Reconcile.** Paste a warehouse report and see only the items where the count differs.

**Orders**
- **Approval queue.** Shopify orders, retailer emails and pasted messages arrive as orders waiting for
  approval. Stock is reserved at once; nothing ships until the order is approved. An order can be put
  on standby or cancelled (which returns its stock).
- **Fulfilment on approval** (`src/lib/fulfil.ts`): book the cheapest label, email the warehouse with
  the label attached, then send tracking to Shopify or create the retailer's Square invoice with
  marked-up shipping. Each finished step is saved, so a retry never repeats one.
- **Label price limit.** Each box has a maximum label price (a default, or per item). If the cheapest
  rate is over the order's limit, nothing is booked and the owner is asked.
- **Manual fallback.** Any service without credentials becomes a step done by hand in the app, so the
  workflow is usable before everything is connected.
- **Notifications.** New orders and anything needing a decision are pushed to subscribed devices.

**Supplier orders**
- **Container planner.** Start from the suggested quantities, fit them around a private-label
  customer's units, see how full the container is, and copy the order message for the supplier.
  Placing the order turns it into incoming stock; receiving it adds it to the ledger.

### How far each connection has been tested

All of the logic above is covered by the test suite, using stand-ins for the outside services.
None of the connectors in `src/lib/connect/` has been run against its live service yet.

| Connection | Status |
|---|---|
| Shopify (orders in, tracking out) | Written against the Admin API schema; not run with live credentials |
| Square invoices | Request shapes mirror existing invoices; not run with live credentials |
| Gmail (send, read) | Not run with live credentials |
| Order reader (Claude) | Not run with live credentials |
| Stock sheet | Not run with live credentials |
| Web push | Not delivered to a real device yet |
| Freightcom | **Unverified.** The official API docs were unreachable when this was written; the request shapes come from third-party integrations. Check against the docs and sandbox first |

## Run it locally

```
npm install
npm run db:setup   # creates local.db, loads the catalogue, and data/private/starting-data.json if present
npm run dev
```

`npm test` runs the test suite. `npm run typecheck` and `npm run lint` check the code.

## Put it online

The app needs a Node host and a hosted SQLite database. It was built with Vercel and Turso in mind;
that combination has not been deployed yet, so treat these steps as the plan rather than a tested recipe.

1. Create a Turso database and copy its URL and auth token.
2. Import this repository into Vercel and set the variables listed in `.env.example`.
3. Deploy. The build runs `npm run db:setup`, which creates the tables and loads the catalogue.
4. Open the app, sign in, go to Settings and load the starting-data file.
5. On a phone, open the site and choose "Add to Home Screen".

`vercel.json` schedules the sync job (Shopify orders, retailer emails, stock sheet) once a day. For orders
to arrive promptly it should run every few minutes, which needs a host plan that allows it. The
"Check Shopify now" button on the Orders page runs a Shopify sync on demand.

### Connecting Shopify

Create an app for the store with permission to read orders and to write fulfilments, then set `SHOPIFY_STORE_DOMAIN` and
its credentials. The first sync reads the past year so the forecast has history; only orders after the
opening stock count reduce stock.

Shopify variants currently have no SKUs, so order lines are matched on product and variant title. If a
title changes, the line appears under "Items the app does not recognise" until it is mapped once.

## Starting-data file

```json
{
  "asOf": "2026-11-30",
  "opening": [{ "sku": "LF-L-Q-A", "qty": 10 }],
  "costs": [{ "sku": "LF-L-Q-A", "unitCostCents": 25000 }],
  "history": [{ "channel": "retail", "ref": "INV-1001", "customer": "Example Store", "date": "2026-11-01",
                "lines": [{ "sku": "LF-L-Q-A", "qty": 1 }] }]
}
```

Loading it twice is safe. History orders feed the forecast and never change stock.

## Not built yet

- Marking an invoice paid in Square from the app (paid status is tracked in the app only).
- Combining several orders from one retailer into a single invoice.
- Sending the supplier message automatically (WeChat has no usable API; it is copy and paste).
