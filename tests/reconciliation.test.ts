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

describe("Reconciliation sessions", () => {
  it("creates a session and attributes a checked-off expense to it", async () => {
    const { user, business } = await createUserWithBusiness("reconsess1@example.com", "Business S");
    mockSessionAs(user.id, "reconsess1@example.com");

    const { POST: createSession } = await import(
      "@/app/api/businesses/[businessId]/reconciliation-sessions/route"
    );
    const sessionRes = await createSession(
      new NextRequest(`http://localhost/api/businesses/${business.id}/reconciliation-sessions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accountName: "Chase ...0745" }),
      }),
      { params: Promise.resolve({ businessId: business.id }) }
    );
    expect(sessionRes.status).toBe(201);
    const session = (await sessionRes.json()).session;
    expect(session.accountName).toBe("Chase ...0745");

    const expense = await prisma.expense.create({
      data: { businessId: business.id, merchant: "Mlily", amount: "75.00", currency: "USD", status: "POSTED" },
    });

    const { PATCH } = await import(
      "@/app/api/businesses/[businessId]/expenses/[expenseId]/reconcile/route"
    );
    const reconcileRes = await PATCH(
      new NextRequest(`http://localhost/api/businesses/${business.id}/expenses/${expense.id}/reconcile`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reconciled: true, sessionId: session.id }),
      }),
      { params: Promise.resolve({ businessId: business.id, expenseId: expense.id }) }
    );
    expect(reconcileRes.status).toBe(200);
    const reconciled = (await reconcileRes.json()).expense;
    expect(reconciled.reconciledSessionId).toBe(session.id);

    const { GET: listSessions } = await import(
      "@/app/api/businesses/[businessId]/reconciliation-sessions/route"
    );
    const listRes = await listSessions(
      new NextRequest(`http://localhost/api/businesses/${business.id}/reconciliation-sessions`),
      { params: Promise.resolve({ businessId: business.id }) }
    );
    const sessions = (await listRes.json()).sessions;
    expect(sessions).toHaveLength(1);
    expect(sessions[0].reconciledCount).toBe(1);
  });

  it("unchecking an expense clears its session link, even though reconciled is now false", async () => {
    const { user, business } = await createUserWithBusiness("reconsess2@example.com", "Business S2");
    mockSessionAs(user.id, "reconsess2@example.com");

    const session = await prisma.reconciliationSession.create({
      data: { businessId: business.id, accountName: "Chase ...0745", createdByUserId: user.id },
    });
    const expense = await prisma.expense.create({
      data: {
        businessId: business.id,
        merchant: "Mlily",
        amount: "75.00",
        currency: "USD",
        status: "POSTED",
        reconciled: true,
        reconciledAt: new Date(),
        reconciledSessionId: session.id,
      },
    });

    const { PATCH } = await import(
      "@/app/api/businesses/[businessId]/expenses/[expenseId]/reconcile/route"
    );
    await PATCH(
      new NextRequest(`http://localhost/api/businesses/${business.id}/expenses/${expense.id}/reconcile`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reconciled: false }),
      }),
      { params: Promise.resolve({ businessId: business.id, expenseId: expense.id }) }
    );

    const updated = await prisma.expense.findUniqueOrThrow({ where: { id: expense.id } });
    expect(updated.reconciled).toBe(false);
    expect(updated.reconciledSessionId).toBeNull();
  });

  it("rejects a sessionId that belongs to a different business, without reconciling the expense", async () => {
    const { user, business: businessA } = await createUserWithBusiness("reconsess3a@example.com", "Business A");
    const { business: businessB } = await createUserWithBusiness("reconsess3b@example.com", "Business B");
    mockSessionAs(user.id, "reconsess3a@example.com");

    const sessionOnB = await prisma.reconciliationSession.create({
      data: { businessId: businessB.id, accountName: "Wrong business's session" },
    });
    const expense = await prisma.expense.create({
      data: { businessId: businessA.id, merchant: "Mlily", amount: "75.00", currency: "USD", status: "POSTED" },
    });

    const { PATCH } = await import(
      "@/app/api/businesses/[businessId]/expenses/[expenseId]/reconcile/route"
    );
    const res = await PATCH(
      new NextRequest(`http://localhost/api/businesses/${businessA.id}/expenses/${expense.id}/reconcile`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reconciled: true, sessionId: sessionOnB.id }),
      }),
      { params: Promise.resolve({ businessId: businessA.id, expenseId: expense.id }) }
    );
    expect(res.status).toBe(400);

    const untouched = await prisma.expense.findUniqueOrThrow({ where: { id: expense.id } });
    expect(untouched.reconciled).toBe(false);
  });

  it("a fresh session's default expenses view only shows what's still unreconciled from a prior session", async () => {
    const { user, business } = await createUserWithBusiness("reconsess4@example.com", "Business S4");
    mockSessionAs(user.id, "reconsess4@example.com");

    const { POST: createSession } = await import(
      "@/app/api/businesses/[businessId]/reconciliation-sessions/route"
    );
    const firstSessionRes = await createSession(
      new NextRequest(`http://localhost/api/businesses/${business.id}/reconciliation-sessions`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ accountName: "Chase ...0745" }),
      }),
      { params: Promise.resolve({ businessId: business.id }) }
    );
    const firstSession = (await firstSessionRes.json()).session;

    const alreadyDone = await prisma.expense.create({
      data: { businessId: business.id, merchant: "Already reconciled", amount: "10.00", currency: "USD", status: "POSTED" },
    });
    const stillPending = await prisma.expense.create({
      data: { businessId: business.id, merchant: "Still pending", amount: "20.00", currency: "USD", status: "POSTED" },
    });

    const { PATCH } = await import(
      "@/app/api/businesses/[businessId]/expenses/[expenseId]/reconcile/route"
    );
    await PATCH(
      new NextRequest(`http://localhost/api/businesses/${business.id}/expenses/${alreadyDone.id}/reconcile`, {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ reconciled: true, sessionId: firstSession.id }),
      }),
      { params: Promise.resolve({ businessId: business.id, expenseId: alreadyDone.id }) }
    );

    // A brand new session starts, and the page's default view (reconciled=false) is requested.
    const { GET } = await import("@/app/api/businesses/[businessId]/expenses/route");
    const res = await GET(
      new NextRequest(`http://localhost/api/businesses/${business.id}/expenses?reconciled=false`),
      { params: Promise.resolve({ businessId: business.id }) }
    );
    const body = await res.json();
    expect(body.expenses.map((e: { id: string }) => e.id)).toEqual([stillPending.id]);
  });
});
