"use client";

import { useActionState } from "react";
import { syncShopifyAction } from "@/app/actions";
import { Notice } from "@/components/ui";

export function SyncButton() {
  const [result, action, pending] = useActionState(() => syncShopifyAction(), null);
  return (
    <form action={action}>
      <button className="btn" disabled={pending}>
        {pending ? "Checking Shopify…" : "Check Shopify now"}
      </button>
      <Notice result={result} />
    </form>
  );
}
