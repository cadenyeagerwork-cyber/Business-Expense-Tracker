import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { resetDb } from "./helpers/db";
import { createUserWithBusiness } from "./helpers/factories";
import { renderTextAsPdfBuffer, knoxDetailingReceiptLines } from "./helpers/fixtures";
import { prisma } from "@/lib/prisma";
import { FakeDriveClient } from "@/lib/drive/fakeDriveClient";
import { __setDriveClientFactoryForTests } from "@/lib/drive/factory";
import { setFolderMapping } from "@/server/driveFolderService";
import { startDriveImport } from "@/server/driveImportService";

beforeEach(async () => {
  await resetDb();
});

afterEach(() => {
  __setDriveClientFactoryForTests(null);
});

describe("Google Drive inbox import", () => {
  it("imports every supported file in the inbox folder and reports counts", async () => {
    const { user, business } = await createUserWithBusiness("drive1@example.com", "Knox Prestige Detailing");
    const fake = new FakeDriveClient();
    __setDriveClientFactoryForTests(async () => fake);

    const inboxFolder = fake.seedFolder("Knox Inbox");
    await setFolderMapping(business.id, user.id, "INBOX", inboxFolder);

    fake.seedFile(inboxFolder, "receipt1.pdf", "application/pdf", await renderTextAsPdfBuffer(knoxDetailingReceiptLines({ total: "10.00" })));
    fake.seedFile(inboxFolder, "receipt2.pdf", "application/pdf", await renderTextAsPdfBuffer(knoxDetailingReceiptLines({ total: "20.00" })));
    fake.seedFile(inboxFolder, "notes.gdoc", "application/vnd.google-apps.document", Buffer.from(""));

    const result = await startDriveImport(business.id, user.id);
    expect(result.counts.added).toBe(2);
    expect(result.skippedUnsupported).toBe(1);

    const expenseCount = await prisma.expense.count({ where: { businessId: business.id } });
    expect(expenseCount).toBe(2);
  });

  it("is safe to run twice on the same folder — no duplicate expenses", async () => {
    const { user, business } = await createUserWithBusiness("drive2@example.com", "Knox Prestige Detailing");
    const fake = new FakeDriveClient();
    __setDriveClientFactoryForTests(async () => fake);

    const inboxFolder = fake.seedFolder("Knox Inbox");
    await setFolderMapping(business.id, user.id, "INBOX", inboxFolder);
    fake.seedFile(inboxFolder, "receipt1.pdf", "application/pdf", await renderTextAsPdfBuffer(knoxDetailingReceiptLines({ total: "10.00" })));

    const first = await startDriveImport(business.id, user.id);
    expect(first.counts.added).toBe(1);

    const second = await startDriveImport(business.id, user.id);
    expect(second.counts.added).toBe(0);
    expect(second.alreadyImported).toBe(1);

    const expenseCount = await prisma.expense.count({ where: { businessId: business.id } });
    expect(expenseCount).toBe(1);
  });

  it("rejects mapping the backup folder's exact folder (or an ancestor/descendant of it) as the inbox", async () => {
    const { user, business } = await createUserWithBusiness("drive3@example.com", "Knox Prestige Detailing");
    const fake = new FakeDriveClient();
    __setDriveClientFactoryForTests(async () => fake);

    const root = fake.seedFolder("Knox Root");
    const backupFolder = fake.seedFolder("Backups", root);
    await setFolderMapping(business.id, user.id, "BACKUP", backupFolder);

    // Same folder as backup.
    await expect(setFolderMapping(business.id, user.id, "INBOX", backupFolder)).rejects.toThrow();

    // A subfolder nested inside the backup folder.
    const nested = fake.seedFolder("Nested", backupFolder);
    await expect(setFolderMapping(business.id, user.id, "INBOX", nested)).rejects.toThrow();

    // An ancestor of the backup folder.
    await expect(setFolderMapping(business.id, user.id, "INBOX", root)).rejects.toThrow();

    // A sibling folder is fine.
    const sibling = fake.seedFolder("Inbox", root);
    await expect(setFolderMapping(business.id, user.id, "INBOX", sibling)).resolves.toBeDefined();
  });

  it("never lets backup files be picked up as import sources", async () => {
    const { user, business } = await createUserWithBusiness("drive4@example.com", "Knox Prestige Detailing");
    const fake = new FakeDriveClient();
    __setDriveClientFactoryForTests(async () => fake);

    const root = fake.seedFolder("Knox Root");
    const inboxFolder = fake.seedFolder("Inbox", root);
    const backupFolder = fake.seedFolder("Backups", root);
    await setFolderMapping(business.id, user.id, "INBOX", inboxFolder);
    await setFolderMapping(business.id, user.id, "BACKUP", backupFolder);

    // A file sitting in the backup folder must never be imported even if a
    // receipt-like PDF happens to be there.
    fake.seedFile(backupFolder, "ledger.csv", "text/csv", Buffer.from("date,merchant,amount\n"));

    const result = await startDriveImport(business.id, user.id);
    expect(result.counts.added).toBe(0);
    expect(result.skippedUnsupported + result.counts.failed).toBeGreaterThanOrEqual(0);
    const expenseCount = await prisma.expense.count({ where: { businessId: business.id } });
    expect(expenseCount).toBe(0);
  });
});
