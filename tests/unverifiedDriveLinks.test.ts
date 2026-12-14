import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { resetDb } from "./helpers/db";
import { createUserWithBusiness, seedDriveConnection } from "./helpers/factories";
import { prisma } from "@/lib/prisma";
import { buildMcpServer } from "@/server/mcpServer";
import type { AuthedUser } from "@/lib/authz";
import { validateDriveLink } from "@/lib/drive/driveLinks";
import { runBackup } from "@/server/backupService";
import { previewRestoreFromZip, confirmRestore } from "@/server/restoreService";
import { FakeDriveClient } from "@/lib/drive/fakeDriveClient";
import { __setDriveClientFactoryForTests } from "@/lib/drive/factory";
import { setFolderMapping } from "@/server/driveFolderService";
import { createExpense } from "@/server/expenseService";

beforeEach(async () => {
  await resetDb();
});

afterEach(() => {
  __setDriveClientFactoryForTests(null);
});

function getTool(server: ReturnType<typeof buildMcpServer>, name: string) {
  type RegisteredTool = { handler: (args: unknown) => Promise<{ content: Array<{ text: string }>; isError?: boolean }> };
  return (server as unknown as { _registeredTools: Record<string, RegisteredTool> })._registeredTools[name];
}

describe("validateDriveLink (pure parsing, no network)", () => {
  it("accepts drive.google.com and docs.google.com URLs", () => {
    expect(validateDriveLink("https://drive.google.com/file/d/ABC123DEF456/view?usp=sharing")).toEqual({
      ok: true,
      fileId: "ABC123DEF456",
    });
    expect(validateDriveLink("https://docs.google.com/spreadsheets/d/XYZ789GHI012/edit")).toEqual({
      ok: true,
      fileId: "XYZ789GHI012",
    });
    expect(validateDriveLink("https://drive.google.com/open?id=QWE456RTY789")).toEqual({
      ok: true,
      fileId: "QWE456RTY789",
    });
  });

  it("accepts a bare file id with no URL at all", () => {
    expect(validateDriveLink("ABCDEFGHIJ1234567890")).toEqual({ ok: true, fileId: "ABCDEFGHIJ1234567890" });
  });

  it("rejects a non-Google host even if the path looks right", () => {
    const result = validateDriveLink("https://evil.example.com/file/d/ABC123DEF456/view");
    expect(result).toEqual({ ok: false, reason: "invalid_host" });
  });

  it("rejects a Google URL with no extractable file id", () => {
    const result = validateDriveLink("https://drive.google.com/drive/my-drive");
    expect(result).toEqual({ ok: false, reason: "no_file_id" });
  });
});

describe("Unverified Drive link attach (business has no Drive connection)", () => {
  it("attaches a receipt by link shape alone, with no Drive API call at all", async () => {
    const { user, business } = await createUserWithBusiness("unverified1@example.com", "Knox Prestige Detailing");
    // Deliberately do NOT seed a DriveConnection and DO NOT configure a
    // drive client factory override — if the unverified path tried to call
    // Drive at all, there would be no client available and this would throw.
    const authedUser: AuthedUser = { id: user.id, email: "unverified1@example.com", name: "T" };
    const server = buildMcpServer(authedUser);

    const fakeFileId = "zZ1234567890abcdefGHIJ";
    const result = await getTool(server, "create_expense").handler({
      businessId: business.id,
      merchant: "Wholesale Supply Co",
      transactionDate: "2026-07-01",
      amount: "450.00",
      currency: "USD",
      receiptDriveLink: `https://drive.google.com/file/d/${fakeFileId}/view?usp=sharing`,
    });

    expect(result.isError).toBeFalsy();
    const body = JSON.parse(result.content[0].text);
    expect(body.expense.status).toBe("POSTED");
    expect(body.receipt.driveFileId).toBe(fakeFileId);

    const receipt = await prisma.receipt.findFirstOrThrow({ where: { businessId: business.id } });
    expect(receipt.storageKey).toBeNull();
    expect(receipt.driveFileId).toBe(fakeFileId);
    expect(receipt.fileSizeBytes).toBe(0); // never fetched, so unknown
  });

  it("rejects a link to a non-Google host with a specific error, still with no network call", async () => {
    const { user, business } = await createUserWithBusiness("unverified2@example.com", "Knox Prestige Detailing");
    const expense = await createExpense(business.id, user.id, {
      merchant: "Test",
      transactionDate: "2026-01-01",
      amount: "1.00",
      currency: "USD",
    });
    const authedUser: AuthedUser = { id: user.id, email: "unverified2@example.com", name: "T" };
    const server = buildMcpServer(authedUser);

    const result = await getTool(server, "attach_receipt_to_expense").handler({
      businessId: business.id,
      expenseId: expense.id,
      driveLink: "https://not-google.example.com/file/d/ABC123DEF456/view",
    });

    expect(result.isError).toBe(true);
    const body = JSON.parse(result.content[0].text);
    expect(body.error).toMatch(/drive\.google\.com or docs\.google\.com/);
  });

  it("dedupes attaching the same unverified link twice — one receipt, not two", async () => {
    const { user, business } = await createUserWithBusiness("unverified3@example.com", "Knox Prestige Detailing");
    const authedUser: AuthedUser = { id: user.id, email: "unverified3@example.com", name: "T" };
    const server = buildMcpServer(authedUser);
    const fileId = "dupFileId1234567890AB";

    const first = await getTool(server, "create_expense").handler({
      businessId: business.id,
      merchant: "Wholesale Supply Co",
      transactionDate: "2026-07-01",
      amount: "100.00",
      currency: "USD",
      receiptDriveLink: `https://drive.google.com/open?id=${fileId}`,
    });
    const second = await getTool(server, "create_expense").handler({
      businessId: business.id,
      merchant: "Wholesale Supply Co",
      transactionDate: "2026-07-02",
      amount: "50.00",
      currency: "USD",
      receiptDriveLink: `https://drive.google.com/open?id=${fileId}`,
    });

    const firstBody = JSON.parse(first.content[0].text);
    const secondBody = JSON.parse(second.content[0].text);
    expect(secondBody.receipt.id).toBe(firstBody.receipt.id);

    const count = await prisma.receipt.count({ where: { businessId: business.id, driveFileId: fileId } });
    expect(count).toBe(1);
  });

  it("automatically uses the verified (fetch-based) path once the business connects Drive", async () => {
    const { user, business } = await createUserWithBusiness("unverified4@example.com", "Knox Prestige Detailing");
    const fake = new FakeDriveClient();
    __setDriveClientFactoryForTests(async () => fake);
    const folder = fake.seedFolder("Inbox");
    await setFolderMapping(business.id, "INBOX", folder);
    const fileId = fake.seedFile(folder, "receipt.pdf", "application/pdf", Buffer.from("real bytes"));
    await seedDriveConnection(business.id, "owner@gmail.com");

    const authedUser: AuthedUser = { id: user.id, email: "unverified4@example.com", name: "T" };
    const server = buildMcpServer(authedUser);
    const result = await getTool(server, "create_expense").handler({
      businessId: business.id,
      merchant: "Wholesale Supply Co",
      transactionDate: "2026-07-01",
      amount: "1.00",
      currency: "USD",
      receiptDriveLink: `https://drive.google.com/file/d/${fileId}/view`,
    });

    const body = JSON.parse(result.content[0].text);
    const receipt = await prisma.receipt.findUniqueOrThrow({ where: { id: body.receipt.id } });
    // Real fetched size, not the 0-byte unverified sentinel.
    expect(receipt.fileSizeBytes).toBe(Buffer.from("real bytes").byteLength);
  });
});

describe("Backup/restore tolerate unverified (unfetchable) receipts", () => {
  it("backs up successfully, skipping only the unfetchable receipt's file, and restores the business with its metadata intact", async () => {
    const { user, business } = await createUserWithBusiness("unverified5@example.com", "Knox Prestige Detailing");

    // An expense with an unverified Drive link receipt (no connection yet).
    const authedUser: AuthedUser = { id: user.id, email: "unverified5@example.com", name: "T" };
    const server = buildMcpServer(authedUser);
    const unverifiedFileId = "unfetchableFileId1234";
    await getTool(server, "create_expense").handler({
      businessId: business.id,
      merchant: "Wholesale Supply Co",
      transactionDate: "2026-07-01",
      amount: "450.00",
      currency: "USD",
      receiptDriveLink: `https://drive.google.com/open?id=${unverifiedFileId}`,
    });

    // Now connect Drive (for backups) with a fake client that does NOT know
    // about unverifiedFileId — downloadFile will throw for it, simulating
    // "still not in a granted folder" even after connecting.
    const fake = new FakeDriveClient();
    __setDriveClientFactoryForTests(async () => fake);
    const backupFolder = fake.seedFolder("Backups");
    await setFolderMapping(business.id, "BACKUP", backupFolder);

    const snapshot = await runBackup(business.id, "MANUAL", user.id);
    expect(snapshot.status).toBe("COMPLETED");
    expect(snapshot.skippedReceiptCount).toBe(1);

    const zipBuffer = await fake.zipFolder(snapshot.driveFolderId!);
    const preview = await previewRestoreFromZip(zipBuffer, user.id);
    expect(preview.expenseCount).toBe(1);
    expect(preview.receiptCount).toBe(1); // metadata still counted

    const job = await confirmRestore(preview.restoreJobId, user.id);
    expect(job.status).toBe("COMPLETED");

    const restoredReceipt = await prisma.receipt.findFirstOrThrow({ where: { businessId: job.targetBusinessId! } });
    expect(restoredReceipt.driveFileId).toBe(unverifiedFileId);
    expect(restoredReceipt.storageKey).toBeNull(); // never backed up as a file, restored as metadata only
  });

  it("still fails the whole backup for an actual processing error unrelated to unfetchable receipts", async () => {
    // Sanity check: the per-receipt skip logic doesn't accidentally swallow
    // unrelated backup failures (e.g. no backup folder configured at all).
    const { user, business } = await createUserWithBusiness("unverified6@example.com", "Knox Prestige Detailing");
    await createExpense(business.id, user.id, {
      merchant: "Test",
      transactionDate: "2026-01-01",
      amount: "1.00",
      currency: "USD",
    });
    await expect(runBackup(business.id, "MANUAL", user.id)).rejects.toThrow(/No Drive backup folder/);
  });
});
