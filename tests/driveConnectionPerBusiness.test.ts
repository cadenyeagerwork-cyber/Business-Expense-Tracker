import { describe, it, expect, beforeEach, vi } from "vitest";
vi.mock("next-auth", () => ({ getServerSession: vi.fn() }));
import { resetDb } from "./helpers/db";
import { createUserWithBusiness, addMember, seedDriveConnection } from "./helpers/factories";
import { prisma } from "@/lib/prisma";
import { NextRequest } from "next/server";
import { buildMcpServer } from "@/server/mcpServer";
import type { AuthedUser } from "@/lib/authz";

type RegisteredTool = { handler: (args: Record<string, unknown>) => Promise<{ content: { text: string }[]; isError?: boolean }> };
function getTool(server: ReturnType<typeof buildMcpServer>, name: string) {
  return (server as unknown as { _registeredTools: Record<string, RegisteredTool> })._registeredTools[name];
}

beforeEach(async () => {
  await resetDb();
});

function mockSessionAs(userId: string, email: string) {
  return import("next-auth").then(({ getServerSession }) => {
    (getServerSession as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
      user: { id: userId, email, name: "Test" },
    });
  });
}

describe("Drive connection is per-business, not per-user", () => {
  it("lets two businesses (even the same user's) hold completely independent connections", async () => {
    const { user, business: businessA } = await createUserWithBusiness("perbiz1@example.com", "Business A");
    const businessB = await prisma.business.create({ data: { name: "Business B" } });
    await addMember(user.id, businessB.id, "OWNER");

    await seedDriveConnection(businessA.id, "account-a@gmail.com");
    await seedDriveConnection(businessB.id, "account-b@gmail.com");

    const connA = await prisma.driveConnection.findUniqueOrThrow({ where: { businessId: businessA.id } });
    const connB = await prisma.driveConnection.findUniqueOrThrow({ where: { businessId: businessB.id } });

    expect(connA.googleAccountEmail).toBe("account-a@gmail.com");
    expect(connB.googleAccountEmail).toBe("account-b@gmail.com");
    expect(connA.id).not.toBe(connB.id);
  });

  it("disconnecting one business's Drive leaves another business's connection and folder mappings untouched", async () => {
    const { user, business: businessA } = await createUserWithBusiness("perbiz2@example.com", "Business A");
    const businessB = await prisma.business.create({ data: { name: "Business B" } });
    await addMember(user.id, businessB.id, "OWNER");

    await seedDriveConnection(businessA.id, "account-a@gmail.com");
    await seedDriveConnection(businessB.id, "account-b@gmail.com");
    await prisma.driveFolderMapping.create({
      data: { businessId: businessB.id, kind: "INBOX", driveFolderId: "folder-b", driveFolderName: "B Inbox" },
    });

    await mockSessionAs(user.id, "perbiz2@example.com");
    const { DELETE } = await import("@/app/api/businesses/[businessId]/drive/connection/route");
    const req = new NextRequest(`http://localhost/api/businesses/${businessA.id}/drive/connection`, { method: "DELETE" });
    const res = await DELETE(req, { params: Promise.resolve({ businessId: businessA.id }) });
    expect(res.status).toBe(200);

    expect(await prisma.driveConnection.findUnique({ where: { businessId: businessA.id } })).toBeNull();

    const stillB = await prisma.driveConnection.findUnique({ where: { businessId: businessB.id } });
    expect(stillB?.googleAccountEmail).toBe("account-b@gmail.com");
    const stillMapping = await prisma.driveFolderMapping.findUnique({
      where: { businessId_kind: { businessId: businessB.id, kind: "INBOX" } },
    });
    expect(stillMapping).not.toBeNull();
  });

  it("disconnecting also clears that business's own folder mappings", async () => {
    const { user, business } = await createUserWithBusiness("perbiz3@example.com", "Business A");
    await seedDriveConnection(business.id, "account-a@gmail.com");
    await prisma.driveFolderMapping.create({
      data: { businessId: business.id, kind: "INBOX", driveFolderId: "folder-a", driveFolderName: "A Inbox" },
    });

    await mockSessionAs(user.id, "perbiz3@example.com");
    const { DELETE } = await import("@/app/api/businesses/[businessId]/drive/connection/route");
    const req = new NextRequest(`http://localhost/api/businesses/${business.id}/drive/connection`, { method: "DELETE" });
    await DELETE(req, { params: Promise.resolve({ businessId: business.id }) });

    const mappings = await prisma.driveFolderMapping.findMany({ where: { businessId: business.id } });
    expect(mappings).toHaveLength(0);
  });

  it("only an OWNER can disconnect a business's Drive, not a plain MEMBER", async () => {
    const { business } = await createUserWithBusiness("perbiz4owner@example.com", "Business A");
    const { user: memberUser } = await createUserWithBusiness("perbiz4member@example.com", "Business M");
    await addMember(memberUser.id, business.id, "MEMBER");
    await seedDriveConnection(business.id, "account-a@gmail.com");

    await mockSessionAs(memberUser.id, "perbiz4member@example.com");
    const { DELETE } = await import("@/app/api/businesses/[businessId]/drive/connection/route");
    const req = new NextRequest(`http://localhost/api/businesses/${business.id}/drive/connection`, { method: "DELETE" });
    const res = await DELETE(req, { params: Promise.resolve({ businessId: business.id }) });

    expect(res.status).toBe(403);
    expect(await prisma.driveConnection.findUnique({ where: { businessId: business.id } })).not.toBeNull();
  });

  it("the picker-token route requires OWNER membership before ever touching Drive", async () => {
    const { business } = await createUserWithBusiness("perbiz6owner@example.com", "Business A");
    const { user: memberUser } = await createUserWithBusiness("perbiz6member@example.com", "Business M");
    await addMember(memberUser.id, business.id, "MEMBER");
    await seedDriveConnection(business.id, "account-a@gmail.com");

    await mockSessionAs(memberUser.id, "perbiz6member@example.com");
    const { GET } = await import("@/app/api/businesses/[businessId]/drive/picker-token/route");
    const req = new NextRequest(`http://localhost/api/businesses/${business.id}/drive/picker-token`);
    const res = await GET(req, { params: Promise.resolve({ businessId: business.id }) });

    expect(res.status).toBe(403);
  });

  it("get_drive_status reports the connection and configured folders an MCP caller must actually use, and is membership-gated", async () => {
    const { user, business } = await createUserWithBusiness("perbiz7@example.com", "Business A");
    const { user: otherUser } = await createUserWithBusiness("perbiz7other@example.com", "Business Other");

    const server = buildMcpServer({ id: user.id, email: "perbiz7@example.com", name: "T" } as AuthedUser);
    const disconnected = await getTool(server, "get_drive_status").handler({ businessId: business.id });
    expect(JSON.parse(disconnected.content[0].text)).toEqual({ connected: false, googleAccountEmail: null, folders: [] });

    await seedDriveConnection(business.id, "account-a@gmail.com");
    await prisma.driveFolderMapping.create({
      data: { businessId: business.id, kind: "INBOX", driveFolderId: "folder-a", driveFolderName: "A Inbox" },
    });

    const connected = await getTool(server, "get_drive_status").handler({ businessId: business.id });
    const body = JSON.parse(connected.content[0].text);
    expect(body.connected).toBe(true);
    expect(body.googleAccountEmail).toBe("account-a@gmail.com");
    expect(body.folders).toEqual([{ kind: "INBOX", driveFolderId: "folder-a", driveFolderName: "A Inbox" }]);

    const otherServer = buildMcpServer({ id: otherUser.id, email: "perbiz7other@example.com", name: "O" } as AuthedUser);
    const denied = await getTool(otherServer, "get_drive_status").handler({ businessId: business.id });
    expect(denied.isError).toBe(true);
  });

  it("the OAuth start route requires a businessId and OWNER membership on it", async () => {
    const { user, business } = await createUserWithBusiness("perbiz5@example.com", "Business A");
    const { user: otherUser } = await createUserWithBusiness("perbiz5other@example.com", "Business Other");

    const { GET } = await import("@/app/api/drive/oauth/start/route");

    await mockSessionAs(user.id, "perbiz5@example.com");
    const missingBizReq = new NextRequest("http://localhost/api/drive/oauth/start");
    const missingBizRes = await GET(missingBizReq);
    expect(missingBizRes.status).toBe(400);

    await mockSessionAs(otherUser.id, "perbiz5other@example.com");
    const notMemberReq = new NextRequest(`http://localhost/api/drive/oauth/start?businessId=${business.id}`);
    const notMemberRes = await GET(notMemberReq);
    expect(notMemberRes.status).toBe(403);
  });
});
