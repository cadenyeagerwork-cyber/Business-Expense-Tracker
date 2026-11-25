import { requirePageBusinessContext } from "@/server/pageAuth";
import { AppNav } from "@/components/AppNav";
import { UploadForm } from "./UploadForm";

export default async function UploadPage() {
  const { businesses, activeBusiness } = await requirePageBusinessContext();

  return (
    <div className="app-shell">
      <AppNav businesses={businesses} activeId={activeBusiness.id} />
      <main className="app-main">
        <h1>Upload receipts — {activeBusiness.name}</h1>
        <p className="muted">
          PDFs, JPGs, and PNGs are accepted. On a phone, this opens your camera too. Everything you upload here is
          assigned to the active business shown in the nav bar.
        </p>
        <UploadForm businessId={activeBusiness.id} />
      </main>
    </div>
  );
}
