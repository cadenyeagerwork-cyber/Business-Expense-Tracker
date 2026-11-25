import { requirePageBusinessContext } from "@/server/pageAuth";
import { AppNav } from "@/components/AppNav";
import { RestoreFlow } from "./RestoreFlow";

export default async function RestorePage() {
  const { businesses, activeBusiness } = await requirePageBusinessContext();

  return (
    <div className="app-shell">
      <AppNav businesses={businesses} activeId={activeBusiness.id} />
      <main className="app-main">
        <h1>Restore from a Drive snapshot</h1>
        <p className="muted">
          Works even if this app&apos;s database or your Drive connection is lost — just download the dated snapshot
          folder from Drive as a ZIP and upload it here. The restore always creates a new business workspace, never
          overwrites an existing one.
        </p>
        <RestoreFlow />
      </main>
    </div>
  );
}
