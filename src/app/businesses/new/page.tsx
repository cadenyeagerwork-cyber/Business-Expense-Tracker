import { requirePageUser } from "@/server/pageAuth";
import { NewBusinessForm } from "./NewBusinessForm";

export default async function NewBusinessPage() {
  await requirePageUser();
  return (
    <main className="app-main" style={{ maxWidth: 420 }}>
      <h1>Create a business workspace</h1>
      <p className="muted">
        Each business keeps its own expenses, receipts, categories, and Drive backups completely separate.
      </p>
      <NewBusinessForm />
    </main>
  );
}
