import { requirePageBusinessContext } from "@/server/pageAuth";
import { AppNav } from "@/components/AppNav";
import { DriveSettingsPanel } from "./DriveSettingsPanel";

export default async function DriveSettingsPage() {
  const { businesses, activeBusiness } = await requirePageBusinessContext();

  return (
    <div className="app-shell">
      <AppNav businesses={businesses} activeId={activeBusiness.id} />
      <main className="app-main">
        <h1>Drive & Backups — {activeBusiness.name}</h1>
        <DriveSettingsPanel businessId={activeBusiness.id} />
      </main>
    </div>
  );
}
