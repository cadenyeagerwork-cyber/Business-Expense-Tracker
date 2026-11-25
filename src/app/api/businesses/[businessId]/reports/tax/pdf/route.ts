import { NextRequest, NextResponse } from "next/server";
import { requireBusinessContext } from "@/server/routeContext";
import { withErrorHandling, HttpError } from "@/lib/http";
import { buildTaxReportData } from "@/server/reportService";
import { buildTaxReportPdf } from "@/server/pdf/taxReportPdf";

export async function GET(req: NextRequest, { params }: { params: Promise<{ businessId: string }> }) {
  return withErrorHandling(async () => {
    const { businessId } = await params;
    await requireBusinessContext(businessId);
    const yearStr = req.nextUrl.searchParams.get("year");
    const year = Number(yearStr);
    if (!yearStr || !Number.isInteger(year)) throw new HttpError(400, "A valid tax year is required");

    const report = await buildTaxReportData(businessId, year);
    const pdf = await buildTaxReportPdf(report);

    return new NextResponse(new Uint8Array(pdf), {
      headers: {
        "Content-Type": "application/pdf",
        "Content-Disposition": `attachment; filename="${report.businessName.replace(/[^a-zA-Z0-9]+/g, "_")}_${year}_tax_report.pdf"`,
      },
    });
  });
}
