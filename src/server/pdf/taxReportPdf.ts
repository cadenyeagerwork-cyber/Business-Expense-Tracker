import PDFDocument from "pdfkit";

export interface LedgerRow {
  date: string;
  merchant: string;
  category: string;
  amount: string;
  currency: string;
  receiptCount: number;
  notes: string | null;
}

export interface ReviewRow {
  merchant: string;
  date: string;
  amount: string;
  currency: string;
  reason: string;
}

export interface CategoryTotalRow {
  name: string;
  total: string;
  count: number;
  cpaAttentionFlag: boolean;
}

export interface TaxReportData {
  businessName: string;
  taxYear: number;
  periodStart: string;
  periodEnd: string;
  grandTotal: string;
  categoryTotals: CategoryTotalRow[];
  ledger: LedgerRow[];
  reviewItems: ReviewRow[];
  generatedAt: string;
}

const MARGIN = 50;
const ROW_HEIGHT = 16;
const PAGE_WIDTH = 612; // US Letter, portrait, points
const PAGE_HEIGHT = 792;
const FOOTER_RESERVE = 30;

type Col = { key: keyof LedgerRow | keyof ReviewRow | keyof CategoryTotalRow; label: string; width: number };

const LEDGER_COLS: Col[] = [
  { key: "date", label: "Date", width: 60 },
  { key: "merchant", label: "Merchant", width: 150 },
  { key: "category", label: "Category", width: 110 },
  { key: "amount", label: "Amount", width: 70 },
  { key: "receiptCount", label: "Receipts", width: 60 },
];

const REVIEW_COLS: Col[] = [
  { key: "merchant", label: "Merchant", width: 150 },
  { key: "date", label: "Date", width: 70 },
  { key: "amount", label: "Amount", width: 80 },
  { key: "reason", label: "Needs review because", width: 150 },
];

const CATEGORY_COLS: Col[] = [
  { key: "name", label: "Category", width: 220 },
  { key: "total", label: "Total", width: 90 },
  { key: "count", label: "Count", width: 60 },
];

function tableWidth(cols: Col[]): number {
  return cols.reduce((a, c) => a + c.width, 0);
}

function drawTableHeader(doc: PDFKit.PDFDocument, cols: Col[], y: number): number {
  doc.font("Helvetica-Bold").fontSize(9).fillColor("#000");
  let x = MARGIN;
  for (const col of cols) {
    doc.text(col.label, x, y, { width: col.width });
    x += col.width;
  }
  doc
    .moveTo(MARGIN, y + 13)
    .lineTo(MARGIN + tableWidth(cols), y + 13)
    .strokeColor("#999999")
    .stroke();
  doc.font("Helvetica").fontSize(9).fillColor("#000");
  return y + 18;
}

/** Renders a titled, paginated table. Column headers and the section title
 * repeat at the top of every new page the table spans, and every page gets
 * a running footer with page numbers (added in a second pass, see
 * `addPageNumbers`, since pdfkit only knows the final page count once all
 * content has been written). */
function renderTable<T extends object>(
  doc: PDFKit.PDFDocument,
  title: string,
  cols: Col[],
  rows: T[],
  startY: number,
  formatCell: (row: T, key: string) => string
): number {
  let y = startY;

  function ensureSpace(needed: number) {
    if (y + needed > PAGE_HEIGHT - MARGIN - FOOTER_RESERVE) {
      doc.addPage();
      y = MARGIN;
      doc.font("Helvetica-Bold").fontSize(11).text(`${title} (continued)`, MARGIN, y);
      y += 20;
      y = drawTableHeader(doc, cols, y);
    }
  }

  doc.font("Helvetica-Bold").fontSize(11).text(title, MARGIN, y);
  y += 18;
  y = drawTableHeader(doc, cols, y);

  if (rows.length === 0) {
    doc.font("Helvetica-Oblique").fontSize(9).text("None", MARGIN, y);
    return y + ROW_HEIGHT;
  }

  for (const row of rows) {
    ensureSpace(ROW_HEIGHT);
    let x = MARGIN;
    for (const col of cols) {
      doc.text(formatCell(row, col.key as string), x, y, { width: col.width, ellipsis: true });
      x += col.width;
    }
    y += ROW_HEIGHT;
  }

  return y + 10;
}

function addPageNumbers(doc: PDFKit.PDFDocument) {
  const range = doc.bufferedPageRange();
  for (let i = range.start; i < range.start + range.count; i++) {
    doc.switchToPage(i);
    doc
      .font("Helvetica")
      .fontSize(8)
      .fillColor("#666666")
      .text(`Page ${i - range.start + 1} of ${range.count}`, MARGIN, PAGE_HEIGHT - MARGIN - 15, {
        width: PAGE_WIDTH - MARGIN * 2,
        align: "center",
      });
  }
}

export async function buildTaxReportPdf(data: TaxReportData): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ size: "LETTER", margin: MARGIN, bufferPages: true });
    const chunks: Buffer[] = [];
    doc.on("data", (chunk) => chunks.push(chunk));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);

    doc.font("Helvetica-Bold").fontSize(18).text(data.businessName);
    doc.font("Helvetica").fontSize(12).text(`Tax Report — ${data.taxYear}`);
    doc.fontSize(10).fillColor("#444").text(`Reporting period: ${data.periodStart} to ${data.periodEnd}`);
    doc.text(`Generated: ${data.generatedAt}`);
    doc.fillColor("#000");
    doc.moveDown(0.5);
    doc.font("Helvetica-Bold").fontSize(13).text(`Grand total: $${data.grandTotal}`);
    doc.font("Helvetica").fontSize(9).fillColor("#444");
    doc.text(
      "Amounts shown are recorded totals, not a tax calculation. Categories flagged below (meals, vehicle, inventory/COGS, fixed assets) commonly need special treatment — your CPA should review deduction eligibility and any required adjustments."
    );
    doc.fillColor("#000");
    doc.moveDown(1);

    let y = doc.y;
    y = renderTable(doc, "Category totals", CATEGORY_COLS, data.categoryTotals, y, (row, key) => {
      const r = row as unknown as CategoryTotalRow;
      if (key === "name") return r.cpaAttentionFlag ? `${r.name} *` : r.name;
      if (key === "total") return `$${r.total}`;
      if (key === "count") return String(r.count);
      return "";
    });
    doc.font("Helvetica-Oblique").fontSize(8).text("* Flagged for CPA attention — may need special tax treatment.", MARGIN, y);
    y += 20;

    y = renderTable(doc, "Itemized ledger", LEDGER_COLS, data.ledger, y, (row, key) => {
      const r = row as unknown as LedgerRow;
      if (key === "amount") return `$${r.amount} ${r.currency}`;
      if (key === "receiptCount") return r.receiptCount > 0 ? String(r.receiptCount) : "—";
      return String(r[key as keyof LedgerRow] ?? "");
    });

    renderTable(doc, "Needs review (excluded from totals above)", REVIEW_COLS, data.reviewItems, y, (row, key) => {
      const r = row as unknown as ReviewRow;
      if (key === "amount") return r.amount ? `$${r.amount} ${r.currency}` : "unknown";
      return String(r[key as keyof ReviewRow] ?? "unknown");
    });

    addPageNumbers(doc);
    doc.end();
  });
}
