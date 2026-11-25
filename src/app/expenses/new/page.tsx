import { requirePageBusinessContext } from "@/server/pageAuth";
import { AppNav } from "@/components/AppNav";
import { ExpenseForm } from "@/components/ExpenseForm";
import { prisma } from "@/lib/prisma";

export default async function NewExpensePage() {
  const { businesses, activeBusiness } = await requirePageBusinessContext();
  const categories = await prisma.category.findMany({
    where: { businessId: activeBusiness.id },
    orderBy: { sortOrder: "asc" },
  });

  return (
    <div className="app-shell">
      <AppNav businesses={businesses} activeId={activeBusiness.id} />
      <main className="app-main">
        <h1>Add expense — {activeBusiness.name}</h1>
        <p className="muted">Recording against the active business shown above and in the nav bar.</p>
        <ExpenseForm businessId={activeBusiness.id} categories={categories} />
      </main>
    </div>
  );
}
