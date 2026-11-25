import { requirePageBusinessContext } from "@/server/pageAuth";
import { AppNav } from "@/components/AppNav";
import { prisma } from "@/lib/prisma";
import { AddCategoryForm } from "./AddCategoryForm";

export default async function CategoriesPage() {
  const { businesses, activeBusiness } = await requirePageBusinessContext();
  const categories = await prisma.category.findMany({
    where: { businessId: activeBusiness.id },
    orderBy: [{ isSystem: "desc" }, { sortOrder: "asc" }],
  });

  return (
    <div className="app-shell">
      <AppNav businesses={businesses} activeId={activeBusiness.id} />
      <main className="app-main">
        <h1>Categories — {activeBusiness.name}</h1>
        <div className="card">
          <AddCategoryForm businessId={activeBusiness.id} />
        </div>
        <table className="data-table">
          <thead>
            <tr>
              <th>Name</th>
              <th>Type</th>
              <th>CPA attention</th>
            </tr>
          </thead>
          <tbody>
            {categories.map((c) => (
              <tr key={c.id}>
                <td>{c.name}</td>
                <td>{c.isSystem ? "Preloaded" : "Custom"}</td>
                <td>{c.cpaAttentionFlag ? <span className="badge warn">Yes</span> : ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </main>
    </div>
  );
}
