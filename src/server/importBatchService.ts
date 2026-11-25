import { prisma } from "@/lib/prisma";
import { HttpError } from "@/lib/http";

export async function getImportBatchStatus(businessId: string, batchId: string) {
  const batch = await prisma.importBatch.findFirst({
    where: { id: batchId, businessId },
    include: { items: true },
  });
  if (!batch) throw new HttpError(404, "Import batch not found");

  const counts = {
    added: batch.items.filter((i) => i.status === "ADDED").length,
    skippedDuplicate: batch.items.filter((i) => i.status === "SKIPPED_DUPLICATE").length,
    needsReview: batch.items.filter((i) => i.status === "NEEDS_REVIEW").length,
    failed: batch.items.filter((i) => i.status === "FAILED").length,
    pending: batch.items.filter((i) => i.status === "PENDING").length,
  };

  return {
    id: batch.id,
    businessId: batch.businessId,
    source: batch.source,
    status: batch.status,
    startedAt: batch.startedAt,
    finishedAt: batch.finishedAt,
    counts,
    items: batch.items.map((i) => ({
      id: i.id,
      status: i.status,
      reviewReason: i.reviewReason,
      failureReason: i.failureReason,
      originalFilename: i.originalFilename,
      driveFileId: i.driveFileId,
      retryCount: i.retryCount,
    })),
  };
}

export async function listReviewItems(businessId: string) {
  return prisma.expense.findMany({
    where: { businessId, status: "PENDING_REVIEW" },
    include: { category: true, receipts: true },
    orderBy: { createdAt: "desc" },
  });
}
