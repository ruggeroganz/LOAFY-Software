import type { Address } from "@/lib/orders";

/** Ship-to inputs. Field names match what the server actions read (shipName, shipLine1, ...). */
export function AddressFields({ value, idPrefix = "ship" }: { value?: Address | null; idPrefix?: string }) {
  const field = (name: string, label: string, initial: string | undefined, extra = "") => (
    <div className={extra}>
      <label className="label" htmlFor={`${idPrefix}-${name}`}>{label}</label>
      <input id={`${idPrefix}-${name}`} name={name} defaultValue={initial ?? ""} className="input" />
    </div>
  );
  return (
    <div className="grid gap-3 sm:grid-cols-6">
      {field("shipName", "Contact name", value?.name, "sm:col-span-3")}
      {field("shipCompany", "Company", value?.company, "sm:col-span-3")}
      {field("shipLine1", "Street address", value?.line1, "sm:col-span-4")}
      {field("shipLine2", "Unit", value?.line2, "sm:col-span-2")}
      {field("shipCity", "City", value?.city, "sm:col-span-2")}
      {field("shipRegion", "Province", value?.region, "sm:col-span-1")}
      {field("shipPostal", "Postal code", value?.postal, "sm:col-span-2")}
      {field("shipCountry", "Country", value?.country ?? "CA", "sm:col-span-1")}
      {field("shipPhone", "Phone", value?.phone, "sm:col-span-3")}
    </div>
  );
}
