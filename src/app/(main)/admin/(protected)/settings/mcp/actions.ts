"use server";

import { verifyAdminSession } from "@/lib/auth/dal";
import { prisma } from "@/lib/db/client";
import { generateApiKey } from "@/lib/mcp/auth";

export async function createMcpApiKey(name: string): Promise<{ plaintext: string }> {
  const session = await verifyAdminSession();
  if (!name.trim()) throw new Error("Name is required");

  const { plaintext, hash, prefix } = generateApiKey();

  await prisma.mcpApiKey.create({
    data: {
      adminUserId: session.adminUserId as string,
      keyHash: hash,
      keyPrefix: prefix,
      name: name.trim(),
    },
  });

  return { plaintext };
}

export async function revokeMcpApiKey(keyId: string) {
  await verifyAdminSession();

  await prisma.mcpApiKey.update({
    where: { id: keyId },
    data: { revokedAt: new Date() },
  });
}
