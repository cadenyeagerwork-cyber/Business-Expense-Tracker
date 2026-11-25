import { describe, it, expect, beforeEach } from "vitest";
import { PDFParse } from "pdf-parse";
import { resetDb } from "./helpers/db";
import { createUserWithBusiness, getUncategorizedId } from "./helpers/factories";
import { createExpense } from "@/server/expenseService";
import { getDashboardTotals } from "@/server/expenseService";
import { buildTaxReportData } from "@/server/reportService";
import { buildTaxReportPdf } from "@/server/pdf/taxReportPdf";
import { prisma } from "@/lib/prisma";

beforeEach(async () => {
  await resetDb();
});

describe("dashboard and tax report reconciliation", () => {
  it("dashboard and tax report totals reconcile to the ledger, including a refund, and exclude pending review", async () => {
    const { user, business } = await createUserWithBusiness("report1@example.com", "Knox Prestige Detailing");
    const uncategorized = await getUncategorizedId(business.id);

    await createExpense(business.id, user.id, {
      merchant: "Home Depot",
      transactionDate: "2026-03-01",
      amount: "100.00",
      currency: "USD",
      categoryId: uncategorized,
    });
    await createExpense(business.id, user.id, {
      merchant: "Home Depot",
      transactionDate: "2026-03-15",
      amount: "-25.00", // refund
      currency: "USD",
      categoryId: uncategorized,
    });
    await createExpense(business.id, user.id, {
      merchant: "Office Depot",
      transactionDate: "2026-04-01",
      amount: "50.00",
      currency: "USD",
      categoryId: uncategorized,
    });
    // Pending review — must never be counted in totals.
    await createExpense(business.id, user.id, {
      merchant: "Mystery Vendor",
      transactionDate: null,
      amount: null,
      currency: "USD",
      categoryId: uncategorized,
    });

    const dashboard = await getDashboardTotals(business.id, "2026-01-01", "2026-12-31");
    expect(dashboard.total).toBe("125.00"); // 100 - 25 + 50
    expect(dashboard.count).toBe(3);
    expect(dashboard.pendingReviewCount).toBe(1);

    const report = await buildTaxReportData(business.id, 2026);
    expect(report.grandTotal).toBe("125.00");
    expect(report.ledger).toHaveLength(3);
    expect(report.reviewItems).toHaveLength(1);

    const ledgerSum = report.ledger.reduce((sum, row) => sum + Number(row.amount), 0);
    expect(ledgerSum.toFixed(2)).toBe(dashboard.total);
  });

  it("renders a multi-page PDF with repeated table headers and page numbers", async () => {
    const { user, business } = await createUserWithBusiness("report2@example.com", "Knox Prestige Detailing");
    const uncategorized = await getUncategorizedId(business.id);

    // Enough rows to force at least a second page of the ledger table.
    for (let i = 0; i < 80; i++) {
      await createExpense(business.id, user.id, {
        merchant: `Vendor ${i}`,
        transactionDate: `2026-01-${String((i % 27) + 1).padStart(2, "0")}`,
        amount: "10.00",
        currency: "USD",
        categoryId: uncategorized,
      });
    }

    const report = await buildTaxReportData(business.id, 2026);
    expect(report.ledger).toHaveLength(80);
    expect(report.grandTotal).toBe("800.00");

    const pdfBuffer = await buildTaxReportPdf(report);
    const parser = new PDFParse({ data: pdfBuffer });
    try {
      const info = await parser.getInfo();
      expect(info.total).toBeGreaterThanOrEqual(2);

      const text = await parser.getText();
      expect(text.text).toContain("Page 1 of");
      expect(text.text).toMatch(/Page \d+ of \d+/);
      expect(text.text).toContain("Itemized ledger");
      expect(text.text).toContain("(continued)");
      // Column headers must repeat on the continuation page.
      const headerOccurrences = text.text.split("Merchant").length - 1;
      expect(headerOccurrences).toBeGreaterThanOrEqual(2);
    } finally {
      await parser.destroy();
    }
  });

  it("flags CPA-attention categories (meals, vehicle, inventory, fixed assets) without altering totals", async () => {
    const { user, business } = await createUserWithBusiness("report3@example.com", "Knox Prestige Detailing");
    const mealsCategory = await prisma.category.findUniqueOrThrow({
      where: { businessId_key: { businessId: business.id, key: "meals" } },
    });

    await createExpense(business.id, user.id, {
      merchant: "Diner",
      transactionDate: "2026-05-01",
      amount: "40.00",
      currency: "USD",
      categoryId: mealsCategory.id,
    });

    const report = await buildTaxReportData(business.id, 2026);
    const mealsTotal = report.categoryTotals.find((c) => c.name === "Meals");
    expect(mealsTotal?.cpaAttentionFlag).toBe(true);
    expect(mealsTotal?.total).toBe("40.00");
    expect(report.grandTotal).toBe("40.00");
  });
});
