import { notFound } from "next/navigation";
import { requirePageBusinessContext } from "@/server/pageAuth";
import { AppNav } from "@/components/AppNav";
import { ExpenseForm } from "@/components/ExpenseForm";
import { prisma } from "@/lib/prisma";

export default async function EditExpensePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const { businesses, activeBusiness } = await requirePageBusinessContext();

  const [expense, categories] = await Promise.all([
    prisma.expense.findFirst({ where: { id, businessId: activeBusiness.id }, include: { receipts: true } }),
    prisma.category.findMany({ where: { businessId: activeBusiness.id }, orderBy: { sortOrder: "asc" } }),
  ]);

  if (!expense) notFound();

  return (
    <div className="app-shell">
      <AppNav businesses={businesses} activeId={activeBusiness.id} />
      <main className="app-main">
        <h1>Edit expense — {activeBusiness.name}</h1>
        <ExpenseForm
          businessId={activeBusiness.id}
          categories={categories}
          initial={{
            id: expense.id,
            merchant: expense.merchant ?? "",
            transactionDate: expense.transactionDate ? expense.transactionDate.toISOString().slice(0, 10) : "",
            amount: expense.amount ? expense.amount.toString() : "",
            currency: expense.currency,
            categoryId: expense.categoryId,
            notes: expense.notes,
            receipts: expense.receipts.map((r) => ({ id: r.id, originalFilename: r.originalFilename })),
          }}
        />
      </main>
    </div>
  );
}
