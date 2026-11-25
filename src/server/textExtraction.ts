import path from "path";
import type { Worker } from "tesseract.js";

const MIN_EMBEDDED_TEXT_LENGTH = 20;
const MAX_OCR_PAGES_PER_PDF = 5;

export interface ExtractionResult {
  text: string;
  engine: "pdf-embedded-text" | "pdf-ocr-fallback" | "image-ocr";
}

let workerPromise: Promise<Worker> | null = null;

/**
 * Lazily creates a single shared Tesseract OCR worker. Uses the English
 * trained-data and WASM core bundled via npm (@tessdata/eng,
 * tesseract.js-core) so OCR runs fully offline — no network or API key
 * required. This is the only OCR engine wired up for v1; a cloud vision
 * provider could be swapped in behind `extractTextFromFile` for higher
 * accuracy on handwriting or very low-quality photos (see README).
 */
function getOcrWorker(): Promise<Worker> {
  if (!workerPromise) {
    // Lazy import keeps tesseract.js out of code paths that never touch OCR.
    workerPromise = import("tesseract.js").then(({ createWorker }) =>
      createWorker("eng", 1, {
        langPath: path.resolve(process.cwd(), "node_modules/@tessdata/eng"),
        corePath: path.resolve(process.cwd(), "node_modules/tesseract.js-core"),
        cacheMethod: "none",
        gzip: true,
        logger: () => {},
      })
    );
  }
  return workerPromise;
}

export async function ocrImageBuffer(buffer: Buffer): Promise<string> {
  const worker = await getOcrWorker();
  const { data } = await worker.recognize(buffer);
  return data.text ?? "";
}

export async function shutdownOcrWorker(): Promise<void> {
  if (workerPromise) {
    const worker = await workerPromise;
    await worker.terminate();
    workerPromise = null;
  }
}

/**
 * Extracts raw text from a receipt file. PDFs use the embedded text layer
 * when present; scanned PDFs with no usable text layer fall back to
 * rendering pages to images and running OCR on them. Photos/scans (JPG/PNG)
 * always go through OCR.
 */
export async function extractTextFromFile(buffer: Buffer, mimeType: string): Promise<ExtractionResult> {
  if (mimeType === "application/pdf") {
    const { PDFParse } = await import("pdf-parse");
    const parser = new PDFParse({ data: buffer });
    try {
      const textResult = await parser.getText();
      const text = (textResult.text ?? "").trim();
      if (text.length >= MIN_EMBEDDED_TEXT_LENGTH) {
        return { text, engine: "pdf-embedded-text" };
      }

      const shot = await parser.getScreenshot({ scale: 2, first: MAX_OCR_PAGES_PER_PDF });
      const ocrTexts: string[] = [];
      for (const page of shot.pages) {
        const pageText = await ocrImageBuffer(Buffer.from(page.data));
        ocrTexts.push(pageText);
      }
      return { text: ocrTexts.join("\n"), engine: "pdf-ocr-fallback" };
    } finally {
      await parser.destroy();
    }
  }

  if (mimeType.startsWith("image/")) {
    const text = await ocrImageBuffer(buffer);
    return { text, engine: "image-ocr" };
  }

  throw new Error(`Unsupported receipt file type: ${mimeType}`);
}
