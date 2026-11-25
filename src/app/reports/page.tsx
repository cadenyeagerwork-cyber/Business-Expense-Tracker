import { requirePageBusinessContext } from "@/server/pageAuth";
import { AppNav } from "@/components/AppNav";
import { ReportPreview } from "./ReportPreview";

export default async function ReportsPage() {
  const { businesses, activeBusiness } = await requirePageBusinessContext();

  return (
    <div className="app-shell">
      <AppNav businesses={businesses} activeId={activeBusiness.id} />
      <main className="app-main">
        <h1>Tax Reports — {activeBusiness.name}</h1>
        <ReportPreview businessId={activeBusiness.id} />
      </main>
    </div>
  );
}
