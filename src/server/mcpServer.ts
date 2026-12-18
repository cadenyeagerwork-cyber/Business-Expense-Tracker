import { z } from "zod";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { AuthedUser } from "@/lib/authz";
import { requireMembership, listMemberBusinessIds } from "@/lib/authz";
import { listBusinessesForUser } from "@/server/businessService";
import { prisma } from "@/lib/prisma";
import { startDriveImport } from "@/server/driveImportService";
import { getImportBatchStatus, listReviewItems } from "@/server/importBatchService";
import { getDashboardTotals, createExpense, updateExpense, deleteExpense, listExpenses } from "@/server/expenseService";
import { attachDriveReceiptLink } from "@/server/receiptLinkService";
import { getFolderMappings } from "@/server/driveFolderService";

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
    "list_categories",
    {
      title: "List a business's expense categories",
      description:
        "Lists the categories available for a business (id, name, whether it's a preloaded Schedule-C category or custom, and whether it needs CPA attention). Call this before create_expense/update_expense to find the right categoryId by name — there is no other way to look one up.",
      inputSchema: {
        businessId: z.string().uuid(),
      },
    },
    async ({ businessId }) => {
      try {
        await requireMembership(user.id, businessId);
        const categories = await prisma.category.findMany({
          where: { businessId },
          orderBy: [{ isSystem: "desc" }, { sortOrder: "asc" }, { name: "asc" }],
        });
        return jsonResult({
          categories: categories.map((c) => ({
            id: c.id,
            name: c.name,
            isSystem: c.isSystem,
            cpaAttentionFlag: c.cpaAttentionFlag,
          })),
        });
      } catch (err) {
        return errorResult(err instanceof Error ? err.message : "Unknown error");
      }
    }
  );

  server.registerTool(
    "get_drive_status",
    {
      title: "Check a business's Google Drive connection",
      description:
        "Reports whether a business has completed Drive OAuth, and which folders (inbox/backup) are configured. A completed connection gives attach_receipt_to_expense/create_expense's receiptDriveLink the verified fetch path (see their descriptions) — but even then, only files the app created, that were explicitly picked via this app's own Google Picker, or that live inside one of the configured folders below, are actually reachable. A file sitting in any other Drive folder — including one named for this business — will fail verification even though the connected account owns it; move or copy it into one of the folders listed here first.",
      inputSchema: {
        businessId: z.string().uuid(),
      },
    },
    async ({ businessId }) => {
      try {
        await requireMembership(user.id, businessId);
        const connection = await prisma.driveConnection.findUnique({ where: { businessId } });
        const mappings = await getFolderMappings(businessId);
        return jsonResult({
          connected: Boolean(connection),
          googleAccountEmail: connection?.googleAccountEmail ?? null,
          folders: mappings.map((m) => ({
            kind: m.kind,
            driveFolderId: m.driveFolderId,
            driveFolderName: m.driveFolderName,
          })),
        });
      } catch (err) {
        return errorResult(err instanceof Error ? err.message : "Unknown error");
      }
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

  server.registerTool(
    "list_expenses",
    {
      title: "List expenses",
      description: "Lists expenses for a business, optionally filtered by date range, category, status, reconciled state, reconciliation session, or a text search over merchant/notes — useful for checking what's already recorded before adding a new one.",
      inputSchema: {
        businessId: z.string().uuid(),
        search: z.string().optional(),
        dateFrom: z.string().optional(),
        dateTo: z.string().optional(),
        categoryId: z.string().uuid().optional(),
        status: z.enum(["POSTED", "PENDING_REVIEW"]).optional(),
        reconciled: z.boolean().optional(),
        reconciledSessionId: z.string().uuid().optional(),
      },
    },
    async ({ businessId, ...filters }) => {
      try {
        await requireMembership(user.id, businessId);
        const expenses = await listExpenses(businessId, filters);
        return jsonResult({
          expenses: expenses.map((e) => ({
            id: e.id,
            merchant: e.merchant,
            transactionDate: e.transactionDate,
            amount: e.amount?.toString() ?? null,
            currency: e.currency,
            category: e.category?.name ?? null,
            notes: e.notes,
            status: e.status,
            reviewReason: e.reviewReason,
            receiptCount: e.receipts.length,
            reconciled: e.reconciled,
            reconciledSessionId: e.reconciledSessionId,
          })),
        });
      } catch (err) {
        return errorResult(err instanceof Error ? err.message : "Unknown error");
      }
    }
  );

  server.registerTool(
    "create_expense",
    {
      title: "Create an expense",
      description:
        "Records a new expense for a business — the write counterpart to manual entry in the app. Date, amount, and currency are required; leaving one out (or a non-USD currency) sends it to review instead of guessing. Call list_categories first to find the right categoryId by name — if omitted, it defaults to Uncategorized rather than being guessed. Optionally pass receiptDriveLink (a Drive share link, or a bare file id) to attach a receipt you've already looked at yourself. If this business has completed its Drive connection, the file is fetched once to verify it's real and dedupe it by content; if not, the link is validated by shape only (host + file id) and attached unverified — no byte-level confirmation, no auto-filled filename/size, dedup only by matching the same link again later.",
      inputSchema: {
        businessId: z.string().uuid(),
        merchant: z.string().min(1),
        transactionDate: z.string().nullable().optional(),
        amount: z.string().nullable().optional(),
        currency: z.string().default("USD"),
        categoryId: z.string().uuid().nullable().optional(),
        notes: z.string().nullable().optional(),
        receiptDriveLink: z.string().optional(),
      },
    },
    async ({ businessId, merchant, transactionDate, amount, currency, categoryId, notes, receiptDriveLink }) => {
      try {
        await requireMembership(user.id, businessId);
        const expense = await createExpense(businessId, user.id, {
          merchant,
          transactionDate: transactionDate ?? null,
          amount: amount ?? null,
          currency,
          categoryId: categoryId ?? undefined,
          notes: notes ?? null,
        });

        let receipt = null;
        if (receiptDriveLink) {
          receipt = await attachDriveReceiptLink(businessId, expense.id, receiptDriveLink);
        }

        return jsonResult({
          expense: { id: expense.id, status: expense.status, reviewReason: expense.reviewReason },
          receipt: receipt ? { id: receipt.id, driveFileId: receipt.driveFileId } : null,
        });
      } catch (err) {
        return errorResult(err instanceof Error ? err.message : "Unknown error");
      }
    }
  );

  server.registerTool(
    "update_expense",
    {
      title: "Update an expense",
      description: "Edits an existing expense's fields. Only the fields you pass are changed. Status is recomputed automatically from the resulting date/amount/currency, exactly like editing it in the app. Call list_categories to find a categoryId by name.",
      inputSchema: {
        businessId: z.string().uuid(),
        expenseId: z.string().uuid(),
        merchant: z.string().min(1).optional(),
        transactionDate: z.string().nullable().optional(),
        amount: z.string().nullable().optional(),
        currency: z.string().optional(),
        categoryId: z.string().uuid().nullable().optional(),
        notes: z.string().nullable().optional(),
      },
    },
    async ({ businessId, expenseId, ...fields }) => {
      try {
        await requireMembership(user.id, businessId);
        const expense = await updateExpense(businessId, expenseId, fields);
        return jsonResult({ expense: { id: expense.id, status: expense.status, reviewReason: expense.reviewReason } });
      } catch (err) {
        return errorResult(err instanceof Error ? err.message : "Unknown error");
      }
    }
  );

  server.registerTool(
    "delete_expense",
    {
      title: "Delete an expense",
      description:
        "Permanently deletes an expense — e.g. a duplicate you found while reconciling receipts. This cannot be undone. Any receipt that was attached to it is NOT deleted, just unlinked (the receipt row still exists and can be attached elsewhere). To guard against deleting the wrong expense by a mistaken or hallucinated id, you must pass expectedMerchant and expectedAmount matching that expense's current merchant and amount exactly as list_expenses reports them (amount as its decimal string, e.g. \"435\" not \"435.00\") — the call is refused, with nothing deleted, if they don't match.",
      inputSchema: {
        businessId: z.string().uuid(),
        expenseId: z.string().uuid(),
        expectedMerchant: z.string().min(1),
        expectedAmount: z.string().min(1),
      },
    },
    async ({ businessId, expenseId, expectedMerchant, expectedAmount }) => {
      try {
        await requireMembership(user.id, businessId);
        const expense = await prisma.expense.findFirst({ where: { id: expenseId, businessId } });
        if (!expense) return errorResult("Expense not found");
        const actualAmount = expense.amount?.toString() ?? null;
        if (expense.merchant !== expectedMerchant || actualAmount !== expectedAmount) {
          return errorResult(
            `expectedMerchant/expectedAmount did not match this expense (actual: merchant=${JSON.stringify(expense.merchant)}, amount=${JSON.stringify(actualAmount)}) — refusing to delete. Re-check with list_expenses and retry with the exact values.`
          );
        }
        await deleteExpense(businessId, expenseId);
        return jsonResult({ deleted: true, expenseId });
      } catch (err) {
        return errorResult(err instanceof Error ? err.message : "Unknown error");
      }
    }
  );

  server.registerTool(
    "attach_receipt_to_expense",
    {
      title: "Attach a Drive receipt link to an expense",
      description:
        "Links a Google Drive file (share link or bare file id) to an existing expense as its receipt. If this business has completed its Drive connection, the file is fetched once to verify access and dedupe against receipts ingested any other way; if not, the link is validated by shape only (host + file id) and attached unverified, with no byte-level confirmation.",
      inputSchema: {
        businessId: z.string().uuid(),
        expenseId: z.string().uuid(),
        driveLink: z.string().min(1),
      },
    },
    async ({ businessId, expenseId, driveLink }) => {
      try {
        await requireMembership(user.id, businessId);
        const receipt = await attachDriveReceiptLink(businessId, expenseId, driveLink);
        return jsonResult({ receipt: { id: receipt.id, driveFileId: receipt.driveFileId } });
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
