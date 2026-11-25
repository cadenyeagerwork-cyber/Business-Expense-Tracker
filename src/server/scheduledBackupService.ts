import { prisma } from "@/lib/prisma";
import { runBackup } from "@/server/backupService";

function computeNextRun(frequency: "DAILY" | "WEEKLY", hourUtc: number, from: Date): Date {
  const next = new Date(from);
  next.setUTCHours(hourUtc, 0, 0, 0);
  if (next <= from) {
    next.setUTCDate(next.getUTCDate() + (frequency === "DAILY" ? 1 : 7));
  } else if (frequency === "WEEKLY") {
    // keep same day-of-week cadence relative to `from`
  }
  return next;
}

/**
 * Runs every business whose scheduled backup is due. Intended to be called
 * by an external scheduler (see README: cron, Vercel Cron, etc.) hitting
 * /api/cron/backups — Next.js itself has no built-in background scheduler,
 * so the actual "when" is driven from outside the app, but all backup
 * logic runs server-side here, never in a browser.
 */
export async function runDueScheduledBackups(): Promise<Array<{ businessId: string; status: string }>> {
  const now = new Date();
  const due = await prisma.business.findMany({
    where: {
      backupScheduleEnabled: true,
      status: "ACTIVE",
      OR: [{ backupNextRunAt: null }, { backupNextRunAt: { lte: now } }],
    },
  });

  const results: Array<{ businessId: string; status: string }> = [];

  for (const business of due) {
    try {
      await runBackup(business.id, "SCHEDULED", null);
      results.push({ businessId: business.id, status: "COMPLETED" });
    } catch (err) {
      results.push({ businessId: business.id, status: `FAILED: ${err instanceof Error ? err.message : "unknown"}` });
    } finally {
      await prisma.business.update({
        where: { id: business.id },
        data: { backupNextRunAt: computeNextRun(business.backupScheduleFrequency, business.backupScheduleHourUtc, now) },
      });
    }
  }

  return results;
}
