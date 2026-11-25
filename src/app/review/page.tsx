import Link from "next/link";
import { requirePageBusinessContext } from "@/server/pageAuth";
import { AppNav } from "@/components/AppNav";
import { listReviewItems } from "@/server/importBatchService";
import { ReceiptLinkButton } from "@/components/ReceiptLinkButton";

export default async function ReviewPage() {
  const { businesses, activeBusiness } = await requirePageBusinessContext();
  const items = await listReviewItems(activeBusiness.id);

  return (
    <div className="app-shell">
      <AppNav businesses={businesses} activeId={activeBusiness.id} />
      <main className="app-main">
        <h1>Needs review — {activeBusiness.name}</h1>
        <p className="muted">
          These receipts or manual entries are missing a required field, have a currency other than USD, or
          couldn&apos;t be assigned to this business with confidence. They are excluded from posted totals until you
          confirm or correct them.
        </p>
        <table className="data-table">
          <thead>
            <tr>
              <th>Merchant</th>
              <th>Date</th>
              <th>Amount</th>
              <th>Reason</th>
              <th>Receipt</th>
              <th></th>
            </tr>
          </thead>
          <tbody>
            {items.map((e) => (
              <tr key={e.id}>
                <td>{e.merchant ?? <span className="muted">unknown</span>}</td>
                <td>{e.transactionDate ? e.transactionDate.toISOString().slice(0, 10) : <span className="muted">unknown</span>}</td>
                <td>{e.amount ? `$${e.amount.toString()} ${e.currency}` : <span className="muted">unknown</span>}</td>
                <td>
                  <span className="badge warn">{e.reviewReason ?? "incomplete"}</span>
                </td>
                <td>
                  {e.receipts.map((r) => (
                    <ReceiptLinkButton key={r.id} businessId={activeBusiness.id} receiptId={r.id} label="View" />
                  ))}
                </td>
                <td>
                  <Link href={`/expenses/${e.id}/edit`}>Review & fix</Link>
                </td>
              </tr>
            ))}
            {items.length === 0 && (
              <tr>
                <td colSpan={6} className="muted">
                  Nothing needs review right now.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </main>
    </div>
  );
}
