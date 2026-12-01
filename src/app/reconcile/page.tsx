import { PageHeader } from "@/components/ui";
import { Reconcile } from "./reconcile";

export const metadata = { title: "Reconcile" };

export default function ReconcilePage() {
  return (
    <div className="mx-auto max-w-3xl">
      <PageHeader title="Reconcile with the warehouse">
        When Acumen sends a stock report, paste it here. You see only the items where their count and the app disagree, and choose
        which to accept.
      </PageHeader>
      <Reconcile />
    </div>
  );
}
