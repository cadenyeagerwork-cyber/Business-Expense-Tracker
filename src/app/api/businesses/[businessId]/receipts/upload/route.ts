import { NextRequest, NextResponse } from "next/server";
import { prisma } from "@/lib/prisma";
import { withErrorHandling, HttpError } from "@/lib/http";
import { requireBusinessContext } from "@/server/routeContext";
import { ingestReceiptFile } from "@/server/receiptPipeline";

const ALLOWED_MIME_TYPES = new Set(["application/pdf", "image/jpeg", "image/png"]);
const MAX_FILE_BYTES = 25 * 1024 * 1024;

/**
 * Direct upload (mobile photo or desktop file picker). Accepts one or more
 * files via multipart/form-data under the "files" field, scoped to the
 * active business taken from the URL. Runs every file through the same
 * ingestReceiptFile pipeline used by Drive imports.
 */
export async function POST(req: NextRequest, { params }: { params: Promise<{ businessId: string }> }) {
  return withErrorHandling(async () => {
    const { businessId } = await params;
    const { user } = await requireBusinessContext(businessId);

    const formData = await req.formData();
    const files = formData.getAll("files").filter((f): f is File => f instanceof File);
    if (files.length === 0) throw new HttpError(400, "No files provided");

    const batch = await prisma.importBatch.create({
      data: { businessId, source: "DIRECT_UPLOAD", triggeredByUserId: user.id },
    });

    const results = [];
    for (const file of files) {
      if (!ALLOWED_MIME_TYPES.has(file.type)) {
        results.push({ filename: file.name, status: "FAILED", reason: `Unsupported file type: ${file.type}` });
        await prisma.importItem.create({
          data: {
            importBatchId: batch.id,
            businessId,
            source: "DIRECT_UPLOAD",
            originalFilename: file.name,
            status: "FAILED",
            failureReason: `Unsupported file type: ${file.type}`,
          },
        });
        continue;
      }
      if (file.size > MAX_FILE_BYTES) {
        results.push({ filename: file.name, status: "FAILED", reason: "File too large (25MB max)" });
        continue;
      }

      const buffer = Buffer.from(await file.arrayBuffer());
      const item = await ingestReceiptFile({
        businessId,
        source: "DIRECT_UPLOAD",
        buffer,
        originalFilename: file.name,
        mimeType: file.type,
        uploadedByUserId: user.id,
        importBatchId: batch.id,
      });
      results.push({
        filename: file.name,
        status: item.status,
        reviewReason: item.reviewReason,
        failureReason: item.failureReason,
        importItemId: item.id,
      });
    }

    await prisma.importBatch.update({ where: { id: batch.id }, data: { status: "COMPLETED", finishedAt: new Date() } });

    const summary = summarize(results);
    return NextResponse.json({ batchId: batch.id, summary, results });
  });
}

function summarize(results: Array<{ status: string }>) {
  return {
    added: results.filter((r) => r.status === "ADDED").length,
    skippedDuplicate: results.filter((r) => r.status === "SKIPPED_DUPLICATE").length,
    needsReview: results.filter((r) => r.status === "NEEDS_REVIEW").length,
    failed: results.filter((r) => r.status === "FAILED").length,
  };
}
