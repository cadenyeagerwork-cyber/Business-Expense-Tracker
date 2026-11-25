import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  /* This app is session/cookie/DB-driven on nearly every route, so the
   * newer cacheComponents prerendering model (which requires explicit
   * Suspense/"use cache" boundaries everywhere) adds friction with no
   * benefit here — disabled in favor of classic dynamic-by-default. */

  // pdf-parse (via pdfjs-dist) and tesseract.js resolve worker/wasm assets
  // relative to their own package files at runtime; bundling them with
  // Turbopack breaks that resolution. Keep them as real node_modules
  // requires on the server instead.
  serverExternalPackages: ["pdf-parse", "pdfjs-dist", "tesseract.js", "tesseract.js-core"],
};

export default nextConfig;
