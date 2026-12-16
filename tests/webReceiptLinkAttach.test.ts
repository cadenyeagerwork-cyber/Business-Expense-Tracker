import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { NextRequest } from "next/server";
import { resetDb } from "./helpers/db";
import { createUserWithBusiness, seedDriveConnection } from "./helpers/factories";
import { renderTextAsPdfBuffer, knoxDetailingReceiptLines } from "./helpers/fixtures";
import { prisma } from "@/lib/prisma";
import { FakeDriveClient } from "@/lib/drive/fakeDriveClient";
import { __setDriveClientFactoryForTests } from "@/lib/drive/factory";
import { setFolderMapping } from "@/server/driveFolderService";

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

afterEach(() => {
  __setDriveClientFactoryForTests(null);
});

describe("Attaching a Drive receipt link from the web app", () => {
  it("creating an expense with a receiptDriveLink attaches it unverified when the business has no Drive connection", async () => {
    const { user, business } = await createUserWithBusiness("weblink1@example.com", "Business A");
    mockSessionAs(user.id, "weblink1@example.com");

    const { POST } = await import("@/app/api/businesses/[businessId]/expenses/route");
    const req = new NextRequest(`http://localhost/api/businesses/${business.id}/expenses`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        merchant: "Mlily",
        transactionDate: "2026-01-01",
        amount: "435.00",
        currency: "USD",
        receiptDriveLink: "https://drive.google.com/file/d/1qRQHMNMXkYj4Jw2OhV2J3MCKUK7ELTOb/view",
      }),
    });
    const res = await POST(req, { params: Promise.resolve({ businessId: business.id }) });
    expect(res.status).toBe(201);
    const { expense } = await res.json();

    const receipt = await prisma.receipt.findFirstOrThrow({ where: { businessId: business.id } });
    expect(receipt.expenseId).toBe(expense.id);
    expect(receipt.driveFileId).toBe("1qRQHMNMXkYj4Jw2OhV2J3MCKUK7ELTOb");
    expect(receipt.storageKey).toBeNull();
  });

  it("attaching a receipt link to an existing expense from the edit form works, and the preview/download route can then resolve it", async () => {
    const { user, business } = await createUserWithBusiness("weblink2@example.com", "Business B");
    mockSessionAs(user.id, "weblink2@example.com");

    const { POST: createExpenseRoute } = await import("@/app/api/businesses/[businessId]/expenses/route");
    const createReq = new NextRequest(`http://localhost/api/businesses/${business.id}/expenses`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ merchant: "Mlily", transactionDate: "2026-01-02", amount: "120.00", currency: "USD" }),
    });
    const createRes = await createExpenseRoute(createReq, { params: Promise.resolve({ businessId: business.id }) });
    const { expense } = await createRes.json();

    const { POST: attachRoute } = await import(
      "@/app/api/businesses/[businessId]/expenses/[expenseId]/receipt-link/route"
    );
    const attachReq = new NextRequest(
      `http://localhost/api/businesses/${business.id}/expenses/${expense.id}/receipt-link`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ driveLink: "https://drive.google.com/file/d/1SnhrmTkyKDUzrfmpoKzi-7lghXcjNBkc/view" }),
      }
    );
    const attachRes = await attachRoute(attachReq, {
      params: Promise.resolve({ businessId: business.id, expenseId: expense.id }),
    });
    expect(attachRes.status).toBe(201);
    const { receipt } = await attachRes.json();
    expect(receipt.driveFileId).toBe("1SnhrmTkyKDUzrfmpoKzi-7lghXcjNBkc");

    const { GET: downloadRoute } = await import(
      "@/app/api/businesses/[businessId]/receipts/[receiptId]/download/route"
    );
    const downloadReq = new NextRequest(
      `http://localhost/api/businesses/${business.id}/receipts/${receipt.id}/download`
    );
    const downloadRes = await downloadRoute(downloadReq, {
      params: Promise.resolve({ businessId: business.id, receiptId: receipt.id }),
    });
    expect(downloadRes.status).toBe(200);
    const downloadBody = await downloadRes.json();
    expect(downloadBody.url).toContain("1SnhrmTkyKDUzrfmpoKzi-7lghXcjNBkc");
    expect(downloadBody.url).toContain("/preview");
  });

  it("uses the verified fetch-based path once the business has a real Drive connection, instead of the unverified fallback", async () => {
    const { user, business } = await createUserWithBusiness("weblink3@example.com", "Business C");
    mockSessionAs(user.id, "weblink3@example.com");

    const fake = new FakeDriveClient();
    __setDriveClientFactoryForTests(async () => fake);
    const inboxFolder = fake.seedFolder("Inbox");
    await setFolderMapping(business.id, "INBOX", inboxFolder);
    await seedDriveConnection(business.id, "owner@gmail.com");
    const fileBuffer = await renderTextAsPdfBuffer(knoxDetailingReceiptLines({ total: "55.00" }));
    const fileId = fake.seedFile(inboxFolder, "receipt.pdf", "application/pdf", fileBuffer);

    const { POST: createExpenseRoute } = await import("@/app/api/businesses/[businessId]/expenses/route");
    const createReq = new NextRequest(`http://localhost/api/businesses/${business.id}/expenses`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ merchant: "Home Depot", transactionDate: "2026-01-03", amount: "55.00", currency: "USD" }),
    });
    const createRes = await createExpenseRoute(createReq, { params: Promise.resolve({ businessId: business.id }) });
    const { expense } = await createRes.json();

    const { POST: attachRoute } = await import(
      "@/app/api/businesses/[businessId]/expenses/[expenseId]/receipt-link/route"
    );
    const attachReq = new NextRequest(
      `http://localhost/api/businesses/${business.id}/expenses/${expense.id}/receipt-link`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ driveLink: `https://drive.google.com/file/d/${fileId}/view` }),
      }
    );
    const attachRes = await attachRoute(attachReq, {
      params: Promise.resolve({ businessId: business.id, expenseId: expense.id }),
    });
    expect(attachRes.status).toBe(201);
    const { receipt } = await attachRes.json();
    expect(receipt.mimeType).toBe("application/pdf");
    expect(receipt.fileSizeBytes).toBe(fileBuffer.byteLength);
  });

  it("returns 403 attaching a receipt link to an expense on a business the caller doesn't belong to", async () => {
    const { business: businessA } = await createUserWithBusiness("weblink4a@example.com", "Business A");
    const { user: userB } = await createUserWithBusiness("weblink4b@example.com", "Business B");
    mockSessionAs(userB.id, "weblink4b@example.com");

    const expense = await prisma.expense.create({
      data: { businessId: businessA.id, merchant: "Mlily", amount: "10.00", currency: "USD", status: "POSTED" },
    });

    const { POST: attachRoute } = await import(
      "@/app/api/businesses/[businessId]/expenses/[expenseId]/receipt-link/route"
    );
    const attachReq = new NextRequest(
      `http://localhost/api/businesses/${businessA.id}/expenses/${expense.id}/receipt-link`,
      {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ driveLink: "https://drive.google.com/file/d/1AbCdEfGhIjKlMnOp/view" }),
      }
    );
    const attachRes = await attachRoute(attachReq, {
      params: Promise.resolve({ businessId: businessA.id, expenseId: expense.id }),
    });
    expect(attachRes.status).toBe(403);
  });
});
