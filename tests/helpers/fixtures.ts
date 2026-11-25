import PDFDocument from "pdfkit";
import { PDFParse } from "pdf-parse";

export async function renderTextAsPdfBuffer(lines: string[]): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const doc = new PDFDocument({ margin: 50 });
    const chunks: Buffer[] = [];
    doc.on("data", (c) => chunks.push(c));
    doc.on("end", () => resolve(Buffer.concat(chunks)));
    doc.on("error", reject);
    doc.fontSize(14);
    for (const line of lines) doc.text(line);
    doc.end();
  });
}

/** Renders text to a PDF then rasterizes page 1 to PNG (pure JS, no system
 * dependencies) — gives us a realistic "scanned photo" fixture that the
 * OCR pipeline must read via tesseract, exactly like a real phone photo. */
export async function renderTextAsPngBuffer(lines: string[]): Promise<Buffer> {
  const pdfBuffer = await renderTextAsPdfBuffer(lines);
  const parser = new PDFParse({ data: pdfBuffer });
  try {
    const shot = await parser.getScreenshot({ scale: 2 });
    return Buffer.from(shot.pages[0].data);
  } finally {
    await parser.destroy();
  }
}

export function knoxDetailingReceiptLines(opts: { total?: string; date?: string } = {}): string[] {
  return [
    "HOME DEPOT",
    "123 Main St",
    `Date: ${opts.date ?? "03/14/2026"}`,
    "Lumber             24.99",
    "Sealant            12.50",
    `Total: $${opts.total ?? "37.49"}`,
    "Thank you for shopping",
  ];
}
