import { prisma } from "@/lib/prisma";
import { HttpError } from "@/lib/http";

/** Starts a new named reconciliation "pass" (e.g. "Chase ...0745, Dec
 * statement"). Expenses checked off while it's active record which
 * session did it — see setExpenseReconciled below. */
export async function createReconciliationSession(businessId: string, userId: string, accountName: string) {
  const trimmed = accountName.trim();
  if (!trimmed) throw new HttpError(400, "Account name is required");
  return prisma.reconciliationSession.create({
    data: { businessId, accountName: trimmed, createdByUserId: userId },
  });
}

export async function listReconciliationSessions(businessId: string) {
  const sessions = await prisma.reconciliationSession.findMany({
    where: { businessId },
    orderBy: { createdAt: "desc" },
    include: { _count: { select: { expenses: true } } },
  });
  return sessions.map((s) => ({
    id: s.id,
    accountName: s.accountName,
    createdAt: s.createdAt,
    reconciledCount: s._count.expenses,
  }));
}

/** Marks (or unmarks) an expense as reconciled against a bank statement.
 * Purely a checklist flag — never touches status/reviewReason, so it can't
 * interfere with the posted/pending-review rules in expenseService.
 *
 * When checking one off with a sessionId, that session must belong to the
 * same business (never trust a client-supplied session id blindly) — this
 * is what lets the next session's default view ("only unreconciled")
 * naturally exclude it. Unchecking always clears the session link,
 * regardless of what's passed, so an expense is never left attributed to
 * a session it's no longer marked reconciled under. */
export async function setExpenseReconciled(
  businessId: string,
  expenseId: string,
  reconciled: boolean,
  sessionId?: string | null
) {
  const existing = await prisma.expense.findFirst({ where: { id: expenseId, businessId } });
  if (!existing) throw new HttpError(404, "Expense not found");

  let reconciledSessionId: string | null = null;
  if (reconciled && sessionId) {
    const session = await prisma.reconciliationSession.findFirst({ where: { id: sessionId, businessId } });
    if (!session) throw new HttpError(400, "That reconciliation session does not belong to this business");
    reconciledSessionId = session.id;
  }

  return prisma.expense.update({
    where: { id: expenseId },
    data: { reconciled, reconciledAt: reconciled ? new Date() : null, reconciledSessionId },
  });
}
