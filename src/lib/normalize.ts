/** Reduces a SKU or product title to a comparison key, so "LOAFY LUXE™ – Queen" and "loafy luxe - queen" match. */
export function aliasKey(label: string): string {
  return label
    .toLowerCase()
    .replace(/[™®]/g, "")
    .replace(/[‐-―]/g, "-")
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/\s+/g, " ")
    .trim();
}
