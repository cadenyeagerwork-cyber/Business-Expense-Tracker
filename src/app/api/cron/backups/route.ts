import { NextRequest, NextResponse } from "next/server";
import { withErrorHandling, HttpError } from "@/lib/http";
import { timingSafeEqual } from "@/lib/crypto";
import { runDueScheduledBackups } from "@/server/scheduledBackupService";

/**
 * Triggers scheduled backups server-side. Call this from an external
 * scheduler (cron, Vercel Cron, a GitHub Actions schedule, etc.) with
 * header `Authorization: Bearer <BACKUP_CRON_SECRET>`. See README for
 * setup. This endpoint does no per-user auth — it's a server-to-server
 * trigger guarded by a shared secret instead.
 */
export async function POST(req: NextRequest) {
  return withErrorHandling(async () => {
    const secret = process.env.BACKUP_CRON_SECRET;
    const provided = req.headers.get("authorization")?.replace(/^Bearer\s+/i, "");
    if (!secret || !provided || !timingSafeEqual(provided, secret)) {
      throw new HttpError(401, "Invalid or missing cron secret");
    }
    const results = await runDueScheduledBackups();
    return NextResponse.json({ results });
  });
}
