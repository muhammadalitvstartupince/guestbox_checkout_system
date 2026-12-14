import { headers } from "next/headers";
import { verifyAdminSession } from "@/lib/auth/dal";
import { prisma } from "@/lib/db/client";
import { McpKeysPanel } from "./McpKeysPanel";

export default async function McpSettingsPage() {
  await verifyAdminSession();
  const h = await headers();
  const host = h.get("host") ?? "localhost:3000";
  const proto = h.get("x-forwarded-proto") ?? (host.startsWith("localhost") ? "http" : "https");
  const appUrl = `${proto}://${host}`;

  const keys = await prisma.mcpApiKey.findMany({
    orderBy: { createdAt: "desc" },
    include: { adminUser: { select: { email: true } } },
  });

  const logs = await prisma.mcpAccessLog.findMany({
    orderBy: { createdAt: "desc" },
    take: 50,
    include: {
      apiKey: {
        select: { name: true, adminUser: { select: { email: true } } },
      },
    },
  });

  return (
    <div className="max-w-4xl space-y-6">
      <div className="rounded-2xl border border-zinc-200 bg-white p-4 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
        <p className="text-sm text-zinc-500 dark:text-zinc-400">
          MCP API keys let admins query order data from AI clients (Claude Desktop, etc.). Each key is scoped to an admin and all access is logged.
        </p>
      </div>

      <McpKeysPanel
        appUrl={appUrl}
        keys={keys.map((k) => ({
          id: k.id,
          name: k.name,
          keyPrefix: k.keyPrefix,
          adminEmail: k.adminUser.email,
          revokedAt: k.revokedAt?.toISOString() ?? null,
          lastUsedAt: k.lastUsedAt?.toISOString() ?? null,
          createdAt: k.createdAt.toISOString(),
        }))}
        logs={logs.map((l) => ({
          id: l.id,
          tool: l.tool,
          params: l.params as Record<string, unknown>,
          adminEmail: l.apiKey.adminUser.email,
          keyName: l.apiKey.name,
          createdAt: l.createdAt.toISOString(),
        }))}
      />
    </div>
  );
}
