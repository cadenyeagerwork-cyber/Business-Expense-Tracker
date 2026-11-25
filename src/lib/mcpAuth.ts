import crypto from "crypto";
import { prisma } from "@/lib/prisma";
import { sha256Hex, randomToken } from "@/lib/crypto";
import type { AuthedUser } from "@/lib/authz";

const KEY_PREFIX = "mcpk_";

export function generateApiKey(): { plaintext: string; hash: string } {
  const plaintext = `${KEY_PREFIX}${randomToken(24)}`;
  return { plaintext, hash: sha256Hex(plaintext) };
}

/** Authenticates an MCP request's bearer token against McpApiKey. Reuses
 * the exact same AuthedUser shape as web session auth, so every downstream
 * service call goes through the identical requireMembership() checks. */
export async function authenticateApiKey(bearerToken: string | null): Promise<AuthedUser> {
  if (!bearerToken) throw new Error("Missing bearer token");
  const hash = sha256Hex(bearerToken);
  const key = await prisma.mcpApiKey.findUnique({ where: { keyHash: hash }, include: { user: true } });
  if (!key || key.revokedAt) throw new Error("Invalid or revoked API key");

  await prisma.mcpApiKey.update({ where: { id: key.id }, data: { lastUsedAt: new Date() } });

  return { id: key.user.id, email: key.user.email, name: key.user.name };
}

export function randomId(): string {
  return crypto.randomUUID();
}
