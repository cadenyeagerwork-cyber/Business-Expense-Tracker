import { describe, it, expect, beforeEach, vi } from "vitest";
import { NextRequest } from "next/server";
import { resetDb } from "./helpers/db";
import { createUserWithBusiness } from "./helpers/factories";
import { prisma } from "@/lib/prisma";

vi.mock("next-auth", () => ({ getServerSession: vi.fn() }));
const { getServerSession } = await import("next-auth");

function mockSessionAs(userId: string, email: string) {
  (getServerSession as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
    user: { id: userId, email, name: "Test" },
  });
}

beforeEach(async () => {
  await resetDb();
  vi.clearAllMocks();
});

describe("Reconciling expenses against a bank statement", () => {
  it("checks an expense off, stamping reconciledAt, then unchecks it, clearing the timestamp", async () => {
    const { user, business } = await createUserWithBusiness("recon1@example.com", "Business R");
    mockSessionAs(user.id, "recon1@example.com");

    const expense = await prisma.expense.create({
      data: { businessId: business.id, merchant: "Mlily", amount: "100.00", currency: "USD", status: "POSTED" },
    });
    expect(expense.reconciled).toBe(false);
    expect(expense.reconciledAt).toBeNull();

    const { PATCH } = await import(
      "@/app/api/businesses/[businessId]/expenses/[expenseId]/reconcile/route"
    );

    const checkReq = new NextRequest(
      `http://localhost/api/businesses/${business.id}/expenses/${expense.id}/reconcile`,
      { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ reconciled: true }) }
    );
    const checkRes = await PATCH(checkReq, { params: Promise.resolve({ businessId: business.id, expenseId: expense.id }) });
    expect(checkRes.status).toBe(200);
    const checked = (await checkRes.json()).expense;
    expect(checked.reconciled).toBe(true);
    expect(checked.reconciledAt).not.toBeNull();

    const uncheckReq = new NextRequest(
      `http://localhost/api/businesses/${business.id}/expenses/${expense.id}/reconcile`,
      { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ reconciled: false }) }
    );
    const uncheckRes = await PATCH(uncheckReq, { params: Promise.resolve({ businessId: business.id, expenseId: expense.id }) });
    const unchecked = (await uncheckRes.json()).expense;
    expect(unchecked.reconciled).toBe(false);
    expect(unchecked.reconciledAt).toBeNull();
  });

  it("returns 403 reconciling an expense on a business the caller doesn't belong to, and leaves it untouched", async () => {
    const { business: businessA } = await createUserWithBusiness("recon2a@example.com", "Business A");
    const { user: userB } = await createUserWithBusiness("recon2b@example.com", "Business B");
    mockSessionAs(userB.id, "recon2b@example.com");

    const expense = await prisma.expense.create({
      data: { businessId: businessA.id, merchant: "Mlily", amount: "50.00", currency: "USD", status: "POSTED" },
    });

    const { PATCH } = await import(
      "@/app/api/businesses/[businessId]/expenses/[expenseId]/reconcile/route"
    );
    const req = new NextRequest(`http://localhost/api/businesses/${businessA.id}/expenses/${expense.id}/reconcile`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reconciled: true }),
    });
    const res = await PATCH(req, { params: Promise.resolve({ businessId: businessA.id, expenseId: expense.id }) });
    expect(res.status).toBe(403);

    const untouched = await prisma.expense.findUniqueOrThrow({ where: { id: expense.id } });
    expect(untouched.reconciled).toBe(false);
  });

  it("returns 404 reconciling an expense id that doesn't belong to the given business", async () => {
    const { business: businessA } = await createUserWithBusiness("recon3a@example.com", "Business A");
    const { user: userB, business: businessB } = await createUserWithBusiness("recon3b@example.com", "Business B");
    mockSessionAs(userB.id, "recon3b@example.com");

    const expenseOnA = await prisma.expense.create({
      data: { businessId: businessA.id, merchant: "Mlily", amount: "50.00", currency: "USD", status: "POSTED" },
    });

    const { PATCH } = await import(
      "@/app/api/businesses/[businessId]/expenses/[expenseId]/reconcile/route"
    );
    const req = new NextRequest(`http://localhost/api/businesses/${businessB.id}/expenses/${expenseOnA.id}/reconcile`, {
      method: "PATCH",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ reconciled: true }),
    });
    const res = await PATCH(req, { params: Promise.resolve({ businessId: businessB.id, expenseId: expenseOnA.id }) });
    expect(res.status).toBe(404);
  });

  it("the expenses list endpoint filters by date range and reconciled state, for the Reconcile page", async () => {
    const { user, business } = await createUserWithBusiness("recon4@example.com", "Business R");
    mockSessionAs(user.id, "recon4@example.com");

    const inRange = await prisma.expense.create({
      data: { businessId: business.id, merchant: "In range", amount: "10.00", currency: "USD", status: "POSTED", transactionDate: new Date("2026-03-15") },
    });
    await prisma.expense.create({
      data: { businessId: business.id, merchant: "Out of range", amount: "20.00", currency: "USD", status: "POSTED", transactionDate: new Date("2026-04-15") },
    });

    const { PATCH } = await import(
      "@/app/api/businesses/[businessId]/expenses/[expenseId]/reconcile/route"
    );
    await PATCH(
      new NextRequest(`http://localhost/api/businesses/${business.id}/expenses/${inRange.id}/reconcile`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reconciled: true }),
      }),
      { params: Promise.resolve({ businessId: business.id, expenseId: inRange.id }) }
    );

    const { GET } = await import("@/app/api/businesses/[businessId]/expenses/route");

    const rangeRes = await GET(
      new NextRequest(`http://localhost/api/businesses/${business.id}/expenses?dateFrom=2026-03-01&dateTo=2026-03-31`),
      { params: Promise.resolve({ businessId: business.id }) }
    );
    const rangeBody = await rangeRes.json();
    expect(rangeBody.expenses).toHaveLength(1);
    expect(rangeBody.expenses[0].merchant).toBe("In range");
    expect(rangeBody.expenses[0].reconciled).toBe(true);

    const unreconciledRes = await GET(
      new NextRequest(`http://localhost/api/businesses/${business.id}/expenses?reconciled=false`),
      { params: Promise.resolve({ businessId: business.id }) }
    );
    const unreconciledBody = await unreconciledRes.json();
    expect(unreconciledBody.expenses.map((e: { merchant: string }) => e.merchant)).toEqual(["Out of range"]);
  });
});
