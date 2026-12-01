/**
 * The official LOAFY SKU list and every other name each item is known by.
 * Contains no stock counts, costs or customer data: those are loaded separately.
 */

export type SupplierGroup = "mattress" | "pillow" | "sleepkit" | "other";

export const SUPPLIER_GROUPS: { key: Exclude<SupplierGroup, "other">; name: string; unit: string }[] = [
  { key: "mattress", name: "Mattress supplier", unit: "mattresses" },
  { key: "pillow", name: "Pillow supplier", unit: "pillows" },
  { key: "sleepkit", name: "Sleep Kit supplier", unit: "kits" },
];

export type CatalogProduct = {
  sku: string;
  name: string;
  family: string;
  size?: string;
  firmness?: string;
  supplierGroup: SupplierGroup;
  packSize?: number;
  reorder?: boolean;
};

export type CatalogAlias = {
  label: string;
  /** null = recognised and ignored (not stocked at the warehouse). */
  sku: string | null;
  multiplier?: number;
  source: "warehouse" | "shopify" | "legacy";
};

const SIZES = [
  ["T", "Twin"],
  ["TXL", "Twin XL"],
  ["F", "Full"],
  ["Q", "Queen"],
  ["K", "King"],
] as const;

const FIRMNESS = [
  ["A", "Medium-Plush"],
  ["B", "Medium-Firm"],
] as const;

const element: CatalogProduct[] = SIZES.map(([code, size]) => ({
  sku: `LF-E-${code}`,
  name: `Element ${size}`,
  family: "Element",
  size,
  supplierGroup: "mattress",
}));

const luxe: CatalogProduct[] = SIZES.flatMap(([code, size]) =>
  FIRMNESS.map(([f, firmness]) => ({
    sku: `LF-L-${code}-${f}`,
    name: `Luxe ${size} ${firmness}`,
    family: "Luxe",
    size,
    firmness,
    supplierGroup: "mattress" as const,
  })),
);

// PureFoam used to share the LF-P- prefix with pillows; it now has its own.
const pureFoam: CatalogProduct[] = SIZES.filter(([code]) => code !== "TXL").map(([code, size]) => ({
  sku: `LF-PF-${code}`,
  name: `PureFoam ${size}`,
  family: "PureFoam",
  size,
  supplierGroup: "mattress",
}));

export const CATALOG: CatalogProduct[] = [
  ...element,
  ...luxe,
  ...pureFoam,
  { sku: "LF-P-S", name: "LOAFY Pillow Standard", family: "Pillow", size: "Standard", supplierGroup: "pillow", packSize: 4 },
  { sku: "LF-P-K", name: "LOAFY Pillow King", family: "Pillow", size: "King", supplierGroup: "pillow", packSize: 4 },
  { sku: "LF-C", name: "Cloud Pillow", family: "Pillow", supplierGroup: "pillow", reorder: false },
  { sku: "LF-SK-Q", name: "Sleep Kit Queen", family: "Sleep Kit", size: "Queen", supplierGroup: "sleepkit" },
  { sku: "LF-SK-K", name: "Sleep Kit King", family: "Sleep Kit", size: "King", supplierGroup: "sleepkit" },
  { sku: "LF-E-SAMPLE", name: "Element Sample", family: "Other", supplierGroup: "other", reorder: false },
  { sku: "LF-L-SAMPLE", name: "Luxe Sample", family: "Other", supplierGroup: "other", reorder: false },
  { sku: "LF-BANNER", name: "Roll-up Banner", family: "Other", supplierGroup: "other", reorder: false },
];

const warehouse = (label: string, sku: string, multiplier = 1): CatalogAlias => ({
  label,
  sku,
  multiplier,
  source: "warehouse",
});

const shopify = (product: string, variant: string, sku: string | null, multiplier = 1): CatalogAlias => ({
  label: shopifyLabel(product, variant),
  sku,
  multiplier,
  source: "shopify",
});

/** Shopify variants carry no SKU, so lines are matched on "Product | Variant". */
export function shopifyLabel(productTitle: string, variantTitle?: string | null): string {
  const variant = variantTitle && variantTitle !== "Default Title" ? variantTitle : "";
  return variant ? `${productTitle} | ${variant}` : productTitle;
}

const ELEMENT_SHOPIFY = "LOAFY Element™ - Original Hybrid";
const LUXE_SHOPIFY = "LOAFY LUXE™ - Premium Hybrid";
const PUREFOAM_SHOPIFY = "LOAFY PureFoam™ – Coil-Free Design";

export const ALIASES: CatalogAlias[] = [
  // Codes that appear on Acumen's stock reports.
  warehouse("LOAFY ORIGIANL FULL", "LF-E-F"),
  warehouse("LOAFY ELEMENT TM (F)", "LF-E-F"),
  warehouse("LF-E-D", "LF-E-F"),
  warehouse("LOAFY ORIGIANL T", "LF-E-T"),
  warehouse("LOAFY ELEMENT TM (T)", "LF-E-TXL"),
  warehouse("LOAFY ORIGIANL Q", "LF-E-Q"),
  warehouse("LOAFY ELEMENT TM (Q)", "LF-E-Q"),
  warehouse("LOAFY ORIGIANL K", "LF-E-K"),
  warehouse("LOAFY ELEMENT TM (K)", "LF-E-K"),
  warehouse("LOAFY ELEMENT SAMPLE", "LF-E-SAMPLE"),
  warehouse("LOAFY LUXE FULL", "LF-L-F-B"),
  warehouse("LOAFY LUXE T", "LF-L-T-B"),
  warehouse("LOAFY LUXE TM (T)", "LF-L-TXL-B"),
  warehouse("LOAFY LUXE TM (Q)", "LF-L-Q-B"),
  warehouse("LOAFY LUXE SAMPLE", "LF-L-SAMPLE"),
  warehouse("LOAFY FOAM T", "LF-PF-T"),
  warehouse("LOAFY FOAM FULL", "LF-PF-F"),
  warehouse("LOAFY FOAM Q", "LF-PF-Q"),
  warehouse("LOAFY FOAM K", "LF-PF-K"),
  // Acumen's pillow codes say "4" but their counts are single pillows.
  warehouse("LF-P-4S", "LF-P-S"),
  warehouse("LF-P-4K", "LF-P-K"),
  warehouse("ROLL UP BANNER", "LF-BANNER"),

  // Old spreadsheet codes. LF-P-K is not listed: it meant both PureFoam King and
  // Pillow King, and now means Pillow King only.
  { label: "LF-L-B-Q", sku: "LF-L-Q-B", source: "legacy" },
  { label: "LF-P-T", sku: "LF-PF-T", source: "legacy" },
  { label: "LF-P-F", sku: "LF-PF-F", source: "legacy" },
  { label: "LF-P-Q", sku: "LF-PF-Q", source: "legacy" },

  // Shopify SKUs for the two-pillow listings.
  { label: "LF-P-S-X2", sku: "LF-P-S", multiplier: 2, source: "shopify" },
  { label: "LF-P-K-X2", sku: "LF-P-K", multiplier: 2, source: "shopify" },

  // Shopify product and variant titles, for orders placed before variants had SKUs.
  ...SIZES.map(([code, size]) => shopify(ELEMENT_SHOPIFY, size, `LF-E-${code}`)),
  ...SIZES.flatMap(([code, size]) =>
    FIRMNESS.map(([f, firmness]) => shopify(LUXE_SHOPIFY, `${size} / ${firmness}`, `LF-L-${code}-${f}`)),
  ),
  ...SIZES.filter(([code]) => code !== "TXL").map(([code, size]) =>
    shopify(PUREFOAM_SHOPIFY, size, `LF-PF-${code}`),
  ),
  shopify("The LOAFY Pillow™", "Standard", "LF-P-S"),
  shopify("The LOAFY Pillow™", "King", "LF-P-K"),
  shopify("The LOAFY Pillow™ (Mattress Perk)", "Standard", "LF-P-S"),
  shopify("The LOAFY Pillow™ (Mattress Perk)", "King", "LF-P-K"),
  shopify("The LOAFY Pillow™ Pair (Mattress Perk)", "Standard", "LF-P-S", 2),
  shopify("The LOAFY Pillow™ Pair (Mattress Perk)", "King", "LF-P-K", 2),
  shopify("LOAFY Cloud™ Pillow", "", "LF-C"),
  shopify("LOAFY Sleep Kit", "Queen", "LF-SK-Q"),
  shopify("LOAFY Sleep Kit", "King", "LF-SK-K"),
  shopify("Element™ Sample", "", "LF-E-SAMPLE"),

  // Sold on Shopify but not stocked at the warehouse.
  shopify("LOAFY Thermo Bottle", "", null),
  shopify("LOAFY Thermo™ Bottle", "", null),
  shopify("LOAFY Hat", "", null),
  shopify("LOAFY Terra™ Pillow", "", null),
  ...["Small", "Medium", "Large", "X-Large"].map((s) => shopify("LOAFY Hoodie", s, null)),
];
