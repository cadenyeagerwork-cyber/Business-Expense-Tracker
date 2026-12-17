import { requirePageBusinessContext } from "@/server/pageAuth";
import { AppNav } from "@/components/AppNav";
import { ReconciliationView } from "@/components/ReconciliationView";

export default async function ReconcilePage() {
  const { businesses, activeBusiness } = await requirePageBusinessContext();

  return (
    <div className="app-shell">
      <AppNav businesses={businesses} activeId={activeBusiness.id} />
      <main className="app-main">
        <h1>Reconcile — {activeBusiness.name}</h1>
        <p className="muted">
          Pick the date range covered by your bank statement, then check off each expense as you
          confirm it against the statement. Checking a box saves immediately — nothing else about
          the expense changes.
        </p>
        <ReconciliationView businessId={activeBusiness.id} />
      </main>
    </div>
  );
}
