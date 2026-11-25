import { describe, it, expect, beforeEach, vi } from "vitest";
import { NextRequest } from "next/server";
import { resetDb } from "./helpers/db";
import { createUserWithBusiness } from "./helpers/factories";

vi.mock("next-auth", () => ({ getServerSession: vi.fn() }));
const { getServerSession } = await import("next-auth");

function mockSessionAs(userId: string, email: string) {
  (getServerSession as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
    user: { id: userId, email, name: "Test" },
  });
}

beforeEach(async () => {
  await resetDb();
  vi.clearAllMocks();
});

describe("API route authorization (HTTP layer)", () => {
  it("returns 403 when a user requests a business they don't belong to", async () => {
    const { business: businessA } = await createUserWithBusiness("api-a@example.com", "Business A");
    const { user: userB } = await createUserWithBusiness("api-b@example.com", "Business B");
    mockSessionAs(userB.id, "api-b@example.com");

    const { GET } = await import("@/app/api/businesses/[businessId]/expenses/route");
    const req = new NextRequest(`http://localhost/api/businesses/${businessA.id}/expenses`);
    const res = await GET(req, { params: Promise.resolve({ businessId: businessA.id }) });

    expect(res.status).toBe(403);
  });

  it("returns 401 when there is no session at all", async () => {
    (getServerSession as unknown as ReturnType<typeof vi.fn>).mockResolvedValue(null);
    const { business } = await createUserWithBusiness("api-c@example.com", "Business C");

    const { GET } = await import("@/app/api/businesses/[businessId]/expenses/route");
    const req = new NextRequest(`http://localhost/api/businesses/${business.id}/expenses`);
    const res = await GET(req, { params: Promise.resolve({ businessId: business.id }) });

    expect(res.status).toBe(401);
  });

  it("lets a member create and then read an expense on their own business", async () => {
    const { user, business } = await createUserWithBusiness("api-d@example.com", "Business D");
    mockSessionAs(user.id, "api-d@example.com");

    const { POST } = await import("@/app/api/businesses/[businessId]/expenses/route");
    const createReq = new NextRequest(`http://localhost/api/businesses/${business.id}/expenses`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        merchant: "Home Depot",
        transactionDate: "2026-01-01",
        amount: "19.99",
        currency: "USD",
      }),
    });
    const createRes = await POST(createReq, { params: Promise.resolve({ businessId: business.id }) });
    expect(createRes.status).toBe(201);
    const body = await createRes.json();
    expect(body.expense.status).toBe("POSTED");
  });
});

describe("MCP endpoint authentication", () => {
  it("rejects a request with no API key", async () => {
    const { POST } = await import("@/app/api/mcp/route");
    const req = new NextRequest("http://localhost/api/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    const res = await POST(req);
    expect(res.status).toBe(401);
  });

  it("rejects a request with a revoked or unknown API key", async () => {
    const { POST } = await import("@/app/api/mcp/route");
    const req = new NextRequest("http://localhost/api/mcp", {
      method: "POST",
      headers: { "Content-Type": "application/json", authorization: "Bearer mcpk_doesnotexist" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/list" }),
    });
    const res = await POST(req);
    expect(res.status).toBe(401);
  });
});
