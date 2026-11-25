import { describe, it, expect, beforeEach } from "vitest";
import { resetDb } from "./helpers/db";
import { createUserWithBusiness, addMember } from "./helpers/factories";
import { requireMembership } from "@/lib/authz";
import { HttpError } from "@/lib/http";
import { createExpense, listExpenses } from "@/server/expenseService";
import { buildMcpServer } from "@/server/mcpServer";

beforeEach(async () => {
  await resetDb();
});

describe("multi-tenant isolation", () => {
  it("lets a member read their own business", async () => {
    const { user, business } = await createUserWithBusiness("owner@example.com", "Knox Prestige Detailing");
    const membership = await requireMembership(user.id, business.id);
    expect(membership.role).toBe("OWNER");
  });

  it("rejects a user who is not a member of the business", async () => {
    const { business: businessA } = await createUserWithBusiness("ownerA@example.com", "Business A");
    const { user: userB } = await createUserWithBusiness("ownerB@example.com", "Business B");

    await expect(requireMembership(userB.id, businessA.id)).rejects.toThrow(HttpError);
    await expect(requireMembership(userB.id, businessA.id)).rejects.toMatchObject({ status: 403 });
  });

  it("keeps expense lists separate per business even for a user who belongs to only one", async () => {
    const { user: userA, business: businessA } = await createUserWithBusiness("a@example.com", "Business A");
    const { business: businessB } = await createUserWithBusiness("b@example.com", "Business B");

    await createExpense(businessA.id, userA.id, {
      merchant: "Home Depot",
      transactionDate: "2026-01-05",
      amount: "42.17",
      currency: "USD",
    });

    // userA is not a member of businessB — any attempt to read it must fail.
    await expect(requireMembership(userA.id, businessB.id)).rejects.toMatchObject({ status: 403 });

    const businessAExpenses = await listExpenses(businessA.id, {});
    expect(businessAExpenses).toHaveLength(1);
    const businessBExpenses = await listExpenses(businessB.id, {});
    expect(businessBExpenses).toHaveLength(0);
  });

  it("enforces membership inside MCP tool calls the same way the web app does", async () => {
    const { user: userA, business: businessA } = await createUserWithBusiness("mcpA@example.com", "Business A");
    const { business: businessB } = await createUserWithBusiness("mcpB@example.com", "Business B");

    const server = buildMcpServer({ id: userA.id, email: "mcpA@example.com", name: "A" });
    type RegisteredTool = { handler: (args: unknown) => Promise<{ content: Array<{ text: string }>; isError?: boolean }> };
    const tools = (server as unknown as { _registeredTools: Record<string, RegisteredTool> })._registeredTools;

    // list_businesses should only ever return businessA for this user.
    const listResult = await tools["list_businesses"].handler({});
    const parsed = JSON.parse(listResult.content[0].text);
    expect(parsed.businesses.map((b: { id: string }) => b.id)).toEqual([businessA.id]);
    expect(parsed.businesses.map((b: { id: string }) => b.id)).not.toContain(businessB.id);

    // get_totals against businessB (a business this user does NOT belong to)
    // must fail, even though the tool accepted the call.
    const totalsResult = await tools["get_totals"].handler({ businessId: businessB.id });
    expect(totalsResult.isError).toBe(true);

    await addMember(userA.id, businessB.id, "MEMBER");
    const totalsResult2 = await tools["get_totals"].handler({ businessId: businessB.id });
    expect(totalsResult2.isError).toBeFalsy();
  });
});
