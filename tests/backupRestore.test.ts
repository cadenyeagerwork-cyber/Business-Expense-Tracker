import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { resetDb } from "./helpers/db";
import { createUserWithBusiness, getUncategorizedId } from "./helpers/factories";
import { renderTextAsPdfBuffer, knoxDetailingReceiptLines } from "./helpers/fixtures";
import { prisma } from "@/lib/prisma";
import { FakeDriveClient } from "@/lib/drive/fakeDriveClient";
import type { DriveClient, DriveFileMeta } from "@/lib/drive/types";
import { __setDriveClientFactoryForTests } from "@/lib/drive/factory";
import { setFolderMapping } from "@/server/driveFolderService";
import { createExpense } from "@/server/expenseService";
import { ingestReceiptFile } from "@/server/receiptPipeline";
import { runBackup } from "@/server/backupService";
import { previewRestoreFromZip, confirmRestore } from "@/server/restoreService";
import { sumDecimals } from "@/lib/money";

beforeEach(async () => {
  await resetDb();
});

afterEach(() => {
  __setDriveClientFactoryForTests(null);
});

/** Wraps a FakeDriveClient and throws on the Nth call to uploadFile, to
 * simulate a backup that fails partway through (e.g. a network blip). */
class FlakyDriveClient implements DriveClient {
  private uploadCount = 0;
  constructor(private inner: FakeDriveClient, private failOnUploadNumber: number) {}

  listFolderFiles(folderId: string): Promise<DriveFileMeta[]> {
    return this.inner.listFolderFiles(folderId);
  }
  downloadFile(fileId: string) {
    return this.inner.downloadFile(fileId);
  }
  async uploadFile(folderId: string, name: string, buffer: Buffer, mimeType: string) {
    this.uploadCount += 1;
    if (this.uploadCount === this.failOnUploadNumber) {
      throw new Error("Simulated network failure during upload");
    }
    return this.inner.uploadFile(folderId, name, buffer, mimeType);
  }
  getFolderMetadata(folderId: string) {
    return this.inner.getFolderMetadata(folderId);
  }
  getFolderAncestorIds(folderId: string) {
    return this.inner.getFolderAncestorIds(folderId);
  }
  createFolder(name: string, parentId?: string) {
    return this.inner.createFolder(name, parentId);
  }
}

async function seedBusinessData(businessId: string, userId: string) {
  const uncategorized = await getUncategorizedId(businessId);
  const customCategory = await prisma.category.create({
    data: { businessId, key: "custom_tools", name: "Custom Tools", sortOrder: 99 },
  });

  const refund = await createExpense(businessId, userId, {
    merchant: "Home Depot",
    transactionDate: "2026-02-05",
    amount: "-30.00",
    currency: "USD",
    categoryId: customCategory.id,
    notes: "Returned defective sealant",
  });

  const pendingReview = await createExpense(businessId, userId, {
    merchant: "Unknown Vendor",
    transactionDate: null,
    amount: null,
    currency: "USD",
    categoryId: uncategorized,
    notes: "Needs manual follow-up",
  });

  const batch = await prisma.importBatch.create({ data: { businessId, source: "DIRECT_UPLOAD" } });
  const receiptPdf = await renderTextAsPdfBuffer(knoxDetailingReceiptLines({ total: "150.00", date: "02/01/2026" }));
  const importItem = await ingestReceiptFile({
    businessId,
    source: "DIRECT_UPLOAD",
    buffer: receiptPdf,
    originalFilename: "home-depot.pdf",
    mimeType: "application/pdf",
    importBatchId: batch.id,
  });
  // Give the auto-posted receipt expense the same custom category + a note,
  // so the round trip exercises category/notes preservation on it too.
  const posted = await prisma.expense.update({
    where: { id: importItem.expenseId! },
    data: { categoryId: customCategory.id, notes: "Supplies for detailing bay" },
  });

  return { posted, refund, pendingReview, customCategory, importItem };
}

describe("Google Drive backup and restore", () => {
  it("round-trips a full business (amounts, categories, notes, pending review, receipt links, and a refund) into a new workspace", async () => {
    const { user, business } = await createUserWithBusiness("backup1@example.com", "Knox Prestige Detailing");
    await seedBusinessData(business.id, user.id);

    const fake = new FakeDriveClient();
    __setDriveClientFactoryForTests(async () => fake);
    const backupFolder = fake.seedFolder("Knox Backups");
    await setFolderMapping(business.id, user.id, "BACKUP", backupFolder);

    const snapshot = await runBackup(business.id, "MANUAL", user.id);
    expect(snapshot.status).toBe("COMPLETED");
    expect(snapshot.driveFolderId).toBeTruthy();

    const zipBuffer = await fake.zipFolder(snapshot.driveFolderId!);

    const preview = await previewRestoreFromZip(zipBuffer, user.id);
    expect(preview.businessName).toBe("Knox Prestige Detailing");
    expect(preview.expenseCount).toBe(3);
    expect(preview.postedCount).toBe(2);
    expect(preview.pendingReviewCount).toBe(1);
    expect(preview.receiptCount).toBe(1);

    const job = await confirmRestore(preview.restoreJobId, user.id);
    expect(job.status).toBe("COMPLETED");
    const newBusinessId = job.targetBusinessId!;
    expect(newBusinessId).not.toBe(business.id);

    const restoredBusiness = await prisma.business.findUniqueOrThrow({ where: { id: newBusinessId } });
    expect(restoredBusiness.status).toBe("ACTIVE");
    expect(restoredBusiness.name).toContain("Knox Prestige Detailing");

    const restoredExpenses = await prisma.expense.findMany({
      where: { businessId: newBusinessId },
      include: { category: true, receipts: true },
    });
    expect(restoredExpenses).toHaveLength(3);

    const postedRestored = restoredExpenses.filter((e) => e.status === "POSTED");
    const total = sumDecimals(postedRestored.map((e) => e.amount));
    expect(total.toFixed(2)).toBe("120.00"); // 150.00 - 30.00 refund

    const refundRow = restoredExpenses.find((e) => e.notes === "Returned defective sealant");
    expect(refundRow?.amount?.toFixed(2)).toBe("-30.00");
    expect(refundRow?.category?.name).toBe("Custom Tools");

    const pendingRow = restoredExpenses.find((e) => e.status === "PENDING_REVIEW");
    expect(pendingRow).toBeTruthy();
    expect(pendingRow?.notes).toBe("Needs manual follow-up");

    const receiptRow = restoredExpenses.find((e) => e.receipts.length > 0);
    expect(receiptRow?.receipts[0].contentHash).toBeTruthy();

    // The restored receipt file must actually be retrievable from storage
    // under the new business, not just referenced in the DB.
    const { getStorageAdapter } = await import("@/lib/storage");
    const storage = await getStorageAdapter();
    const storageKey = receiptRow!.receipts[0].storageKey;
    expect(storageKey).toBeTruthy(); // this fixture is a DIRECT_UPLOAD, always stored
    const bytes = await storage.getObject(storageKey!);
    expect(bytes.byteLength).toBeGreaterThan(0);
  });

  it("preserves the previous successful snapshot when a later backup fails partway through", async () => {
    const { user, business } = await createUserWithBusiness("backup2@example.com", "Knox Prestige Detailing");
    await seedBusinessData(business.id, user.id);

    const fake = new FakeDriveClient();
    const backupFolder = fake.seedFolder("Knox Backups");

    __setDriveClientFactoryForTests(async () => fake);
    await setFolderMapping(business.id, user.id, "BACKUP", backupFolder);

    const firstSnapshot = await runBackup(business.id, "MANUAL", user.id);
    expect(firstSnapshot.status).toBe("COMPLETED");

    // Second attempt: the 2nd uploadFile call in the whole run (ledger.csv
    // succeeds, export.json fails) simulates a mid-backup network failure.
    const flaky = new FlakyDriveClient(fake, 2);
    __setDriveClientFactoryForTests(async () => flaky);

    await expect(runBackup(business.id, "MANUAL", user.id)).rejects.toThrow(/Simulated network failure/);

    const snapshots = await prisma.backupSnapshot.findMany({
      where: { businessId: business.id },
      orderBy: { startedAt: "asc" },
    });
    expect(snapshots).toHaveLength(2);
    expect(snapshots[0].status).toBe("COMPLETED");
    expect(snapshots[1].status).toBe("FAILED");

    // The first snapshot's Drive folder is completely untouched and still
    // independently restorable.
    const zipBuffer = await fake.zipFolder(snapshots[0].driveFolderId!);
    const preview = await previewRestoreFromZip(zipBuffer, user.id);
    expect(preview.expenseCount).toBe(3);
  });

  it("retries a restore safely after the stashed snapshot expires, without creating a half-restored business", async () => {
    const { user, business } = await createUserWithBusiness("backup3@example.com", "Knox Prestige Detailing");
    await seedBusinessData(business.id, user.id);

    const fake = new FakeDriveClient();
    __setDriveClientFactoryForTests(async () => fake);
    const backupFolder = fake.seedFolder("Knox Backups");
    await setFolderMapping(business.id, user.id, "BACKUP", backupFolder);

    const snapshot = await runBackup(business.id, "MANUAL", user.id);
    const zipBuffer = await fake.zipFolder(snapshot.driveFolderId!);
    const preview = await previewRestoreFromZip(zipBuffer, user.id);

    // Simulate the stashed upload having expired/been cleaned up.
    const { getStorageAdapter } = await import("@/lib/storage");
    await (await getStorageAdapter()).deleteObject(`restore-temp/${preview.restoreJobId}.zip`);

    await expect(confirmRestore(preview.restoreJobId, user.id)).rejects.toThrow();

    const job = await prisma.restoreJob.findUniqueOrThrow({ where: { id: preview.restoreJobId } });
    expect(job.status).toBe("FAILED");
    expect(job.targetBusinessId).toBeNull();

    // No orphaned/incomplete business should be visible as active.
    const activeBusinesses = await prisma.business.findMany({ where: { status: "ACTIVE" } });
    expect(activeBusinesses.map((b) => b.id)).not.toContain(job.targetBusinessId);
  });
});
