# LOAFY Ops

Stock, orders and reorder planning for LOAFY. A web app that installs on a phone or laptop home screen.

This repository holds code only. Stock counts, costs, retailer names and sales history live in the
database and are loaded from a private file that is never committed (`data/private/` is git-ignored).

## What it does today (phase 1)

- **One SKU list.** Every product has one official code (`src/lib/catalog.ts`). Old warehouse codes,
  spreadsheet typos and Shopify titles are aliases that resolve to it. Pillow cartons convert to single pillows.
- **Stock ledger.** Stock on hand is the sum of dated movements: opening count, shipments, deliveries,
  corrections and warehouse counts. Nothing is overwritten.
- **Shopify sync.** New orders reduce stock; cancelled orders put it back; items it cannot identify wait
  on the Orders page until you say what they are.
- **Reorder forecast.** Sales rate per item (weighted to the last 90 days), run-out date, last safe order
  date and a suggested quantity. Each supplier's range is judged as a whole, so a slow seller at zero
  never triggers an order by itself.
- **Incoming.** Supplier orders on the water count toward cover and become stock when marked received.
- **Reconcile.** Paste a warehouse report and see only the items where the count differs.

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

`vercel.json` schedules a Shopify sync once a day; the "Check Shopify now" button on the Orders page runs
one on demand.

### Connecting Shopify

Create an app for the store with the `read_orders` permission, then set `SHOPIFY_STORE_DOMAIN` and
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

## Planned

- **Phase 2: order inbox.** Shopify and retailer email orders arrive as drafts with a phone notification.
  Each waits for approval: fulfil, or put on standby. Approval emails Acumen and drafts the Square invoice
  (shipping plus markup, retailer payment terms; paid status is marked by hand because retailers pay by e-transfer).
- **Phase 3: labels.** Freightcom rates and booking. Each package type has a maximum label price: at or
  below it the label is booked on approval; above it nothing is bought and a notification asks what to do.
- **Phase 4: containers and supplier orders.** Private-label orders as the anchor of a container, with the
  LOAFY add-on list built from the forecast.
