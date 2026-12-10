#!/usr/bin/env node
/**
 * One-time self-heal for a specific migration that failed in production
 * before its backfill logic was fixed (see git history for
 * 20261202180000_drive_connection_per_business). Postgres runs each
 * migration in a transaction, so a failed migration's SQL changes were
 * already rolled back by the database itself — only Prisma's own
 * bookkeeping thinks it's still "failed", which blocks every later
 * migrate deploy until resolved.
 *
 * Safe to run on every build: if that migration isn't in a failed state
 * (a fresh database, or one that's already been resolved), the resolve
 * command errors and this script just logs that and moves on — it never
 * blocks the following `prisma migrate deploy`.
 *
 * Remove this script and the build script's reference to it once the
 * affected production database has redeployed successfully once.
 */
// eslint-disable-next-line @typescript-eslint/no-require-imports -- plain CJS script, run directly via `node`, not built
const { execSync } = require("child_process");

const MIGRATION = "20261202180000_drive_connection_per_business";

try {
  execSync(`npx prisma migrate resolve --rolled-back ${MIGRATION}`, { stdio: "inherit" });
  console.log(`[resolve-stuck-migration] Marked ${MIGRATION} as rolled back; migrate deploy will retry it.`);
} catch {
  console.log(`[resolve-stuck-migration] Nothing to resolve for ${MIGRATION} (not in a failed state) — continuing.`);
}
