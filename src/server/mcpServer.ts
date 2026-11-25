import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { AuthedUser } from "@/lib/authz";
import { requireMembership, listMemberBusinessIds } from "@/lib/authz";
import { listBusinessesForUser } from "@/server/businessService";
import { prisma } from "@/lib/prisma";
import { startDriveImport } from "@/server/driveImportService";
import { getImportBatchStatus, listReviewItems } from "@/server/importBatchService";
import { getDashboardTotals } from "@/server/expenseService";

function jsonResult(data: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(data, null, 2) }] };
}

function errorResult(message: string) {
  return { content: [{ type: "text" as const, text: JSON.stringify({ error: message }) }], isError: true };
}

/**
 * Builds a fresh MCP server bound to one authenticated user. Every tool
 * below funnels through the exact same requireMembership() chokepoint the
 * web app uses — an MCP caller can never see or act on a business the
 * authenticated user isn't a member of, which is what the "user who
 * belongs to only one business" acceptance test exercises over MCP too.
 */
export function buildMcpServer(user: AuthedUser): McpServer {
  const server = new McpServer({ name: "expense-tracker", version: "1.0.0" });

  server.registerTool(
    "list_businesses",
    {
      title: "List authorized businesses",
      description: "Lists every business workspace the authenticated caller is a member of.",
      inputSchema: {},
    },
    async () => {
      const businesses = await listBusinessesForUser(user.id);
      return jsonResult({ businesses });
    }
  );

  server.registerTool(
    "start_drive_import",
    {
      title: "Start a Drive receipt import",
      description:
        "Starts importing receipts from a business's configured Google Drive inbox folder. If folderId is given, it must match that business's already-configured inbox folder — it is verified, never trusted blindly.",
      inputSchema: {
        businessId: z.string().uuid(),
        folderId: z.string().optional(),
      },
    },
    async ({ businessId, folderId }) => {
      try {
        await requireMembership(user.id, businessId);

        if (folderId) {
          const mapping = await prisma.driveFolderMapping.findUnique({
            where: { businessId_kind: { businessId, kind: "INBOX" } },
          });
          if (!mapping || mapping.driveFolderId !== folderId) {
            return errorResult("folderId does not match this business's configured inbox folder");
          }
        }

        const result = await startDriveImport(businessId, user.id);
        return jsonResult(result);
      } catch (err) {
        return errorResult(err instanceof Error ? err.message : "Unknown error");
      }
    }
  );

  server.registerTool(
    "get_import_status",
    {
      title: "Check an import batch's status",
      description: "Returns counts (added/skipped/needs review/failed) and item detail for a Drive or upload import batch.",
      inputSchema: {
        businessId: z.string().uuid(),
        batchId: z.string().uuid(),
      },
    },
    async ({ businessId, batchId }) => {
      try {
        await requireMembership(user.id, businessId);
        const status = await getImportBatchStatus(businessId, batchId);
        return jsonResult(status);
      } catch (err) {
        return errorResult(err instanceof Error ? err.message : "Unknown error");
      }
    }
  );

  server.registerTool(
    "list_review_items",
    {
      title: "List items needing review",
      description: "Lists expenses pending review (missing fields, non-USD currency, business-name conflicts, or likely duplicates) for a business.",
      inputSchema: {
        businessId: z.string().uuid(),
      },
    },
    async ({ businessId }) => {
      try {
        await requireMembership(user.id, businessId);
        const items = await listReviewItems(businessId);
        return jsonResult({
          items: items.map((e) => ({
            id: e.id,
            merchant: e.merchant,
            transactionDate: e.transactionDate,
            amount: e.amount?.toString() ?? null,
            currency: e.currency,
            reviewReason: e.reviewReason,
            receiptCount: e.receipts.length,
          })),
        });
      } catch (err) {
        return errorResult(err instanceof Error ? err.message : "Unknown error");
      }
    }
  );

  server.registerTool(
    "get_totals",
    {
      title: "Get expense totals",
      description: "Returns posted totals, monthly breakdown, and category totals for a business and optional date range.",
      inputSchema: {
        businessId: z.string().uuid(),
        dateFrom: z.string().optional(),
        dateTo: z.string().optional(),
      },
    },
    async ({ businessId, dateFrom, dateTo }) => {
      try {
        await requireMembership(user.id, businessId);
        const totals = await getDashboardTotals(businessId, dateFrom, dateTo);
        return jsonResult(totals);
      } catch (err) {
        return errorResult(err instanceof Error ? err.message : "Unknown error");
      }
    }
  );

  return server;
}

export async function assertCallerBusinessIds(userId: string): Promise<string[]> {
  return listMemberBusinessIds(userId);
}
