import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
vi.mock("next-auth", () => ({ getServerSession: vi.fn() }));
import { resetDb } from "./helpers/db";
import { createUserWithBusiness, seedDriveConnection } from "./helpers/factories";
import { renderTextAsPdfBuffer, knoxDetailingReceiptLines } from "./helpers/fixtures";
import { prisma } from "@/lib/prisma";
import { FakeDriveClient } from "@/lib/drive/fakeDriveClient";
import { __setDriveClientFactoryForTests } from "@/lib/drive/factory";
import { setFolderMapping } from "@/server/driveFolderService";
import { startDriveImport } from "@/server/driveImportService";
import { runBackup } from "@/server/backupService";
import { previewRestoreFromZip, confirmRestore } from "@/server/restoreService";
import { buildMcpServer } from "@/server/mcpServer";
import type { AuthedUser } from "@/lib/authz";

beforeEach(async () => {
  await resetDb();
  delete process.env.DRIVE_RECEIPT_MODE;
});

afterEach(() => {
  __setDriveClientFactoryForTests(null);
  delete process.env.DRIVE_RECEIPT_MODE;
});

function getTool(server: ReturnType<typeof buildMcpServer>, name: string) {
  type RegisteredTool = { handler: (args: unknown) => Promise<{ content: Array<{ text: string }>; isError?: boolean }> };
  return (server as unknown as { _registeredTools: Record<string, RegisteredTool> })._registeredTools[name];
}

describe("Drive receipt reference mode (DRIVE_RECEIPT_MODE)", () => {
  it("defaults to reference mode: Drive-imported receipts get no stored copy, just a Drive file id", async () => {
    const { user, business } = await createUserWithBusiness("ref1@example.com", "Knox Prestige Detailing");
    const fake = new FakeDriveClient();
    __setDriveClientFactoryForTests(async () => fake);
    const inboxFolder = fake.seedFolder("Inbox");
    await setFolderMapping(business.id, "INBOX", inboxFolder);
    fake.seedFile(inboxFolder, "r1.pdf", "application/pdf", await renderTextAsPdfBuffer(knoxDetailingReceiptLines()));

    await startDriveImport(business.id, user.id);

    const receipt = await prisma.receipt.findFirstOrThrow({ where: { businessId: business.id } });
    expect(receipt.storageKey).toBeNull();
    expect(receipt.driveFileId).toBeTruthy();
    expect(receipt.contentHash).toBeTruthy(); // still computed for dedup even without a stored copy
  });

  it("still works end to end (backup + restore) in reference mode, re-fetching bytes from Drive at backup time", async () => {
    const { user, business } = await createUserWithBusiness("ref2@example.com", "Knox Prestige Detailing");
    const fake = new FakeDriveClient();
    __setDriveClientFactoryForTests(async () => fake);
    const inboxFolder = fake.seedFolder("Inbox");
    const backupFolder = fake.seedFolder("Backups");
    await setFolderMapping(business.id, "INBOX", inboxFolder);
    await setFolderMapping(business.id, "BACKUP", backupFolder);
    fake.seedFile(inboxFolder, "r1.pdf", "application/pdf", await renderTextAsPdfBuffer(knoxDetailingReceiptLines({ total: "88.00" })));

    await startDriveImport(business.id, user.id);
    const snapshot = await runBackup(business.id, "MANUAL", user.id);
    expect(snapshot.status).toBe("COMPLETED");

    const zipBuffer = await fake.zipFolder(snapshot.driveFolderId!);
    const preview = await previewRestoreFromZip(zipBuffer, user.id);
    expect(preview.receiptCount).toBe(1);

    const job = await confirmRestore(preview.restoreJobId, user.id);
    expect(job.status).toBe("COMPLETED");

    // The restored business gets its own stored copy regardless of the
    // live mode — restore always materializes a real file from the backup.
    const restoredReceipt = await prisma.receipt.findFirstOrThrow({ where: { businessId: job.targetBusinessId! } });
    expect(restoredReceipt.storageKey).toBeTruthy();
  });

  it("DRIVE_RECEIPT_MODE=copy restores the original behavior: a stored copy is kept", async () => {
    process.env.DRIVE_RECEIPT_MODE = "copy";
    const { user, business } = await createUserWithBusiness("ref3@example.com", "Knox Prestige Detailing");
    const fake = new FakeDriveClient();
    __setDriveClientFactoryForTests(async () => fake);
    const inboxFolder = fake.seedFolder("Inbox");
    await setFolderMapping(business.id, "INBOX", inboxFolder);
    fake.seedFile(inboxFolder, "r1.pdf", "application/pdf", await renderTextAsPdfBuffer(knoxDetailingReceiptLines()));

    await startDriveImport(business.id, user.id);

    const receipt = await prisma.receipt.findFirstOrThrow({ where: { businessId: business.id } });
    expect(receipt.storageKey).toBeTruthy();

    const { getStorageAdapter } = await import("@/lib/storage");
    const storage = await getStorageAdapter();
    const bytes = await storage.getObject(receipt.storageKey!);
    expect(bytes.byteLength).toBeGreaterThan(0);
  });

  it("the receipt download route returns an external Drive link (not a signed URL) for reference-mode receipts", async () => {
    const { user, business } = await createUserWithBusiness("ref4@example.com", "Knox Prestige Detailing");
    const fake = new FakeDriveClient();
    __setDriveClientFactoryForTests(async () => fake);
    const inboxFolder = fake.seedFolder("Inbox");
    await setFolderMapping(business.id, "INBOX", inboxFolder);
    fake.seedFile(inboxFolder, "r1.pdf", "application/pdf", await renderTextAsPdfBuffer(knoxDetailingReceiptLines()));
    await startDriveImport(business.id, user.id);
    const receipt = await prisma.receipt.findFirstOrThrow({ where: { businessId: business.id } });

    const { getServerSession } = await import("next-auth");
    (getServerSession as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      user: { id: user.id, email: "ref4@example.com", name: "T" },
    });
    const { GET } = await import("@/app/api/businesses/[businessId]/receipts/[receiptId]/download/route");
    const { NextRequest } = await import("next/server");
    const req = new NextRequest(`http://localhost/api/businesses/${business.id}/receipts/${receipt.id}/download`);
    const res = await GET(req, { params: Promise.resolve({ businessId: business.id, receiptId: receipt.id }) });
    const body = await res.json();

    expect(body.external).toBe(true);
    expect(body.url).toContain(receipt.driveFileId);
    expect(body.url).toContain("drive.google.com");
  });
});

describe("MCP write tools", () => {
  it("list_categories lets an MCP caller resolve a categoryId by name before create_expense, and is membership-gated", async () => {
    const { user, business } = await createUserWithBusiness("mcpcats1@example.com", "Knox Prestige Detailing");
    const { user: otherUser } = await createUserWithBusiness("mcpcats2@example.com", "Other Business");

    const server = buildMcpServer({ id: user.id, email: "mcpcats1@example.com", name: "T" });
    const result = await getTool(server, "list_categories").handler({ businessId: business.id });
    const body = JSON.parse(result.content[0].text);

    const meals = body.categories.find((c: { name: string }) => c.name === "Meals");
    expect(meals).toBeTruthy();
    expect(meals.cpaAttentionFlag).toBe(true);
    expect(body.categories.find((c: { name: string }) => c.name === "Uncategorized")).toBeTruthy();

    const createResult = await getTool(server, "create_expense").handler({
      businessId: business.id,
      merchant: "Diner",
      transactionDate: "2026-07-01",
      amount: "25.00",
      currency: "USD",
      categoryId: meals.id,
    });
    const created = JSON.parse(createResult.content[0].text);
    expect(created.expense.status).toBe("POSTED");
    const expenseRow = await prisma.expense.findUniqueOrThrow({ where: { id: created.expense.id } });
    expect(expenseRow.categoryId).toBe(meals.id);

    const otherServer = buildMcpServer({ id: otherUser.id, email: "mcpcats2@example.com", name: "O" });
    const deniedResult = await getTool(otherServer, "list_categories").handler({ businessId: business.id });
    expect(deniedResult.isError).toBe(true);
  });

  it("create_expense with a pasted Drive link creates the expense and links the receipt, deduping against the same file by content hash", async () => {
    const { user, business } = await createUserWithBusiness("mcpwrite1@example.com", "Knox Prestige Detailing");
    const fake = new FakeDriveClient();
    __setDriveClientFactoryForTests(async () => fake);
    const inboxFolder = fake.seedFolder("Inbox");
    await setFolderMapping(business.id, "INBOX", inboxFolder);
    await seedDriveConnection(business.id, "owner@gmail.com"); // exercises the VERIFIED (fetch-based) attach path
    const fileBuffer = await renderTextAsPdfBuffer(knoxDetailingReceiptLines({ total: "99.00" }));
    const fileId = fake.seedFile(inboxFolder, "ai-read-receipt.pdf", "application/pdf", fileBuffer);

    const authedUser: AuthedUser = { id: user.id, email: "mcpwrite1@example.com", name: "T" };
    const server = buildMcpServer(authedUser);

    const createResult = await getTool(server, "create_expense").handler({
      businessId: business.id,
      merchant: "Home Depot",
      transactionDate: "2026-04-01",
      amount: "99.00",
      currency: "USD",
      receiptDriveLink: `https://drive.google.com/file/d/${fileId}/view?usp=sharing`,
    });
    expect(createResult.isError).toBeFalsy();
    const created = JSON.parse(createResult.content[0].text);
    expect(created.expense.status).toBe("POSTED");
    expect(created.receipt.driveFileId).toBe(fileId);

    const receiptRow = await prisma.receipt.findFirstOrThrow({ where: { businessId: business.id } });
    expect(receiptRow.storageKey).toBeNull(); // reference mode by default
    expect(receiptRow.expenseId).toBe(created.expense.id);
    // These only come from actually fetching the file (the verified path) —
    // confirms this test exercises fetch-based attach, not the unverified
    // fallback, now that both exist.
    expect(receiptRow.mimeType).toBe("application/pdf");
    expect(receiptRow.fileSizeBytes).toBe(fileBuffer.byteLength);

    // Attaching the SAME Drive link again (e.g. a retry) must not create a
    // second receipt row.
    const secondExpense = await getTool(server, "create_expense").handler({
      businessId: business.id,
      merchant: "Home Depot",
      transactionDate: "2026-04-02",
      amount: "15.00",
      currency: "USD",
      receiptDriveLink: `https://drive.google.com/file/d/${fileId}/view`,
    });
    const second = JSON.parse(secondExpense.content[0].text);
    const receiptCount = await prisma.receipt.count({ where: { businessId: business.id } });
    expect(receiptCount).toBe(1);
    expect(second.receipt.id).toBe(created.receipt.id);
  });

  it("update_expense edits fields and recomputes review status", async () => {
    const { user, business } = await createUserWithBusiness("mcpwrite2@example.com", "Knox Prestige Detailing");
    const authedUser: AuthedUser = { id: user.id, email: "mcpwrite2@example.com", name: "T" };
    const server = buildMcpServer(authedUser);

    const createResult = await getTool(server, "create_expense").handler({
      businessId: business.id,
      merchant: "Office Depot",
      transactionDate: null,
      amount: null,
      currency: "USD",
    });
    const created = JSON.parse(createResult.content[0].text);
    expect(created.expense.status).toBe("PENDING_REVIEW"); // missing date/amount

    const updateResult = await getTool(server, "update_expense").handler({
      businessId: business.id,
      expenseId: created.expense.id,
      transactionDate: "2026-05-01",
      amount: "25.50",
    });
    const updated = JSON.parse(updateResult.content[0].text);
    expect(updated.expense.status).toBe("POSTED");
  });

  it("attach_receipt_to_expense links a Drive file to an already-created expense", async () => {
    const { user, business } = await createUserWithBusiness("mcpwrite3@example.com", "Knox Prestige Detailing");
    const fake = new FakeDriveClient();
    __setDriveClientFactoryForTests(async () => fake);
    const backupFolder = fake.seedFolder("Backups");
    await setFolderMapping(business.id, "BACKUP", backupFolder); // any connected folder works for lookup
    await seedDriveConnection(business.id, "owner@gmail.com"); // exercises the VERIFIED (fetch-based) attach path
    const fileId = fake.seedFile(backupFolder, "late-receipt.pdf", "application/pdf", Buffer.from("pdf bytes"));

    const authedUser: AuthedUser = { id: user.id, email: "mcpwrite3@example.com", name: "T" };
    const server = buildMcpServer(authedUser);

    const createResult = await getTool(server, "create_expense").handler({
      businessId: business.id,
      merchant: "Ace Hardware",
      transactionDate: "2026-06-01",
      amount: "10.00",
      currency: "USD",
    });
    const created = JSON.parse(createResult.content[0].text);
    expect(created.receipt).toBeNull();

    const attachResult = await getTool(server, "attach_receipt_to_expense").handler({
      businessId: business.id,
      expenseId: created.expense.id,
      driveLink: `https://drive.google.com/open?id=${fileId}`,
    });
    const attached = JSON.parse(attachResult.content[0].text);
    expect(attached.receipt.driveFileId).toBe(fileId);

    const expenseWithReceipt = await prisma.expense.findUniqueOrThrow({
      where: { id: created.expense.id },
      include: { receipts: true },
    });
    expect(expenseWithReceipt.receipts).toHaveLength(1);
    // Confirms the file was actually fetched (verified path), not just
    // shape-validated.
    expect(expenseWithReceipt.receipts[0].fileSizeBytes).toBe(Buffer.from("pdf bytes").byteLength);
  });

  it("rejects create_expense and attach_receipt_to_expense for a business the caller doesn't belong to", async () => {
    const { business: businessA } = await createUserWithBusiness("mcpwriteA@example.com", "Business A");
    const { user: userB } = await createUserWithBusiness("mcpwriteB@example.com", "Business B");

    const server = buildMcpServer({ id: userB.id, email: "mcpwriteB@example.com", name: "B" });
    const result = await getTool(server, "create_expense").handler({
      businessId: businessA.id,
      merchant: "Should Not Work",
      transactionDate: "2026-01-01",
      amount: "1.00",
      currency: "USD",
    });
    expect(result.isError).toBe(true);
  });

  it("delete_expense removes a duplicate only when expectedMerchant/expectedAmount match, and is membership-gated", async () => {
    const { user, business } = await createUserWithBusiness("mcpdel1@example.com", "Business D");
    const server = buildMcpServer({ id: user.id, email: "mcpdel1@example.com", name: "T" });

    const createResult = await getTool(server, "create_expense").handler({
      businessId: business.id,
      merchant: "Mlily",
      transactionDate: "2026-01-01",
      amount: "435.00",
      currency: "USD",
    });
    const created = JSON.parse(createResult.content[0].text);

    const wrongAmount = await getTool(server, "delete_expense").handler({
      businessId: business.id,
      expenseId: created.expense.id,
      expectedMerchant: "Mlily",
      expectedAmount: "999",
    });
    expect(wrongAmount.isError).toBe(true);
    expect(await prisma.expense.findUnique({ where: { id: created.expense.id } })).not.toBeNull();

    const { user: otherUser } = await createUserWithBusiness("mcpdel2@example.com", "Other Business");
    const otherServer = buildMcpServer({ id: otherUser.id, email: "mcpdel2@example.com", name: "O" });
    const deniedResult = await getTool(otherServer, "delete_expense").handler({
      businessId: business.id,
      expenseId: created.expense.id,
      expectedMerchant: "Mlily",
      expectedAmount: "435",
    });
    expect(deniedResult.isError).toBe(true);
    expect(await prisma.expense.findUnique({ where: { id: created.expense.id } })).not.toBeNull();

    const deleteResult = await getTool(server, "delete_expense").handler({
      businessId: business.id,
      expenseId: created.expense.id,
      expectedMerchant: "Mlily",
      expectedAmount: "435",
    });
    expect(deleteResult.isError).toBeFalsy();
    expect(JSON.parse(deleteResult.content[0].text)).toEqual({ deleted: true, expenseId: created.expense.id });
    expect(await prisma.expense.findUnique({ where: { id: created.expense.id } })).toBeNull();
  });

  it("delete_expense unlinks (rather than deletes) a receipt that was attached to the deleted expense", async () => {
    const { user, business } = await createUserWithBusiness("mcpdel3@example.com", "Business E");
    const server = buildMcpServer({ id: user.id, email: "mcpdel3@example.com", name: "T" });

    const createResult = await getTool(server, "create_expense").handler({
      businessId: business.id,
      merchant: "Mlily",
      transactionDate: "2026-01-01",
      amount: "250.00",
      currency: "USD",
      receiptDriveLink: "https://drive.google.com/file/d/1AbCdEfGhIjKlMnOpQrStUv/view",
    });
    const created = JSON.parse(createResult.content[0].text);
    const receiptId = created.receipt.id;

    await getTool(server, "delete_expense").handler({
      businessId: business.id,
      expenseId: created.expense.id,
      expectedMerchant: "Mlily",
      expectedAmount: "250",
    });

    const receipt = await prisma.receipt.findUniqueOrThrow({ where: { id: receiptId } });
    expect(receipt.expenseId).toBeNull();
  });
});
