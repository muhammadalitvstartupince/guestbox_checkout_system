"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createMcpApiKey, revokeMcpApiKey } from "./actions";

interface ApiKeyRow {
  id: string;
  name: string;
  keyPrefix: string;
  adminEmail: string;
  revokedAt: string | null;
  lastUsedAt: string | null;
  createdAt: string;
}

interface LogRow {
  id: string;
  tool: string;
  params: Record<string, unknown>;
  adminEmail: string;
  keyName: string;
  createdAt: string;
}

export function McpKeysPanel({ keys, logs, appUrl }: { keys: ApiKeyRow[]; logs: LogRow[]; appUrl: string }) {
  const router = useRouter();
  const [tab, setTab] = useState<"keys" | "logs" | "setup">("keys");
  const [showCreate, setShowCreate] = useState(false);
  const [name, setName] = useState("");
  const [newKey, setNewKey] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [copied, setCopied] = useState<string | null>(null);

  function copyText(text: string, id: string) {
    navigator.clipboard.writeText(text).then(
      () => { setCopied(id); setTimeout(() => setCopied(null), 2000); },
      () => {
        // Fallback for non-secure contexts (HTTP)
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        document.execCommand("copy");
        document.body.removeChild(ta);
        setCopied(id);
        setTimeout(() => setCopied(null), 2000);
      },
    );
  }

  async function handleCreate() {
    if (!name.trim()) return;
    setLoading(true);
    try {
      const { plaintext } = await createMcpApiKey(name.trim());
      setNewKey(plaintext);
      setName("");
      setShowCreate(false);
      router.refresh();
    } catch {
      alert("Failed to create key");
    } finally {
      setLoading(false);
    }
  }

  async function handleRevoke(id: string) {
    if (!confirm("Revoke this API key? It will stop working immediately.")) return;
    await revokeMcpApiKey(id);
    router.refresh();
  }

  const fmt = (iso: string) => new Date(iso).toLocaleString();

  return (
    <>
      {/* New key reveal */}
      {newKey && (
        <div className="rounded-2xl border border-green-300 bg-green-50 p-4 dark:border-green-700 dark:bg-green-900/20">
          <p className="mb-2 text-sm font-medium text-green-800 dark:text-green-300">
            New API key created. Copy it now — it won&apos;t be shown again.
          </p>
          <code className="block break-all rounded bg-green-100 px-3 py-2 text-xs text-green-900 dark:bg-green-800/40 dark:text-green-200">
            {newKey}
          </code>
          <button
            onClick={() => copyText(newKey, "newkey")}
            className="mt-2 text-xs text-green-700 underline dark:text-green-400"
          >
            {copied === "newkey" ? "Copied!" : "Copy to clipboard"}
          </button>
          <button
            onClick={() => setNewKey(null)}
            className="ml-4 mt-2 text-xs text-zinc-500 underline"
          >
            Dismiss
          </button>
        </div>
      )}

      {/* Tabs */}
      <div className="flex gap-1 rounded-lg bg-zinc-100 p-1 dark:bg-zinc-800">
        {([["keys", "API Keys"], ["logs", "Access Logs"], ["setup", "Setup Guide"]] as const).map(([t, label]) => (
          <button
            key={t}
            onClick={() => setTab(t)}
            className={`flex-1 rounded-md px-3 py-1.5 text-sm font-medium transition ${
              tab === t
                ? "bg-white text-zinc-900 shadow-sm dark:bg-zinc-700 dark:text-white"
                : "text-zinc-500 hover:text-zinc-700 dark:text-zinc-400"
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === "keys" && (
        <div className="rounded-2xl border border-zinc-200 bg-white shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
          <div className="flex items-center justify-between border-b border-zinc-100 p-4 dark:border-zinc-800">
            <h2 className="text-sm font-semibold text-zinc-700 dark:text-zinc-300">MCP API Keys</h2>
            <button
              onClick={() => setShowCreate(!showCreate)}
              className="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-indigo-700"
            >
              Generate New Key
            </button>
          </div>

          {showCreate && (
            <div className="flex items-end gap-3 border-b border-zinc-100 p-4 dark:border-zinc-800">
              <div className="flex-1">
                <label className="mb-1 block text-xs text-zinc-500 dark:text-zinc-400">Key name</label>
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder='e.g. "My Claude Desktop"'
                  className="w-full rounded-lg border border-zinc-300 bg-white px-3 py-1.5 text-sm dark:border-zinc-700 dark:bg-zinc-800 dark:text-white"
                  onKeyDown={(e) => e.key === "Enter" && handleCreate()}
                />
              </div>
              <button
                onClick={handleCreate}
                disabled={loading || !name.trim()}
                className="rounded-lg bg-green-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-green-700 disabled:opacity-50"
              >
                {loading ? "Creating..." : "Create"}
              </button>
            </div>
          )}

          {keys.length === 0 ? (
            <p className="p-4 text-sm text-zinc-400">No API keys yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-zinc-100 text-xs text-zinc-500 dark:border-zinc-800 dark:text-zinc-400">
                    <th className="px-4 py-2">Name</th>
                    <th className="px-4 py-2">Key</th>
                    <th className="px-4 py-2">Admin</th>
                    <th className="px-4 py-2">Created</th>
                    <th className="px-4 py-2">Last Used</th>
                    <th className="px-4 py-2">Status</th>
                    <th className="px-4 py-2"></th>
                  </tr>
                </thead>
                <tbody>
                  {keys.map((k) => (
                    <tr key={k.id} className="border-b border-zinc-50 dark:border-zinc-800/50">
                      <td className="px-4 py-2 font-medium text-zinc-700 dark:text-zinc-300">{k.name}</td>
                      <td className="px-4 py-2">
                        <code className="text-xs text-zinc-500">{k.keyPrefix}****</code>
                      </td>
                      <td className="px-4 py-2 text-xs text-zinc-500">{k.adminEmail}</td>
                      <td className="px-4 py-2 text-xs text-zinc-500">{fmt(k.createdAt)}</td>
                      <td className="px-4 py-2 text-xs text-zinc-500">{k.lastUsedAt ? fmt(k.lastUsedAt) : "Never"}</td>
                      <td className="px-4 py-2">
                        {k.revokedAt ? (
                          <span className="rounded bg-red-100 px-2 py-0.5 text-xs text-red-700 dark:bg-red-900/30 dark:text-red-400">Revoked</span>
                        ) : (
                          <span className="rounded bg-green-100 px-2 py-0.5 text-xs text-green-700 dark:bg-green-900/30 dark:text-green-400">Active</span>
                        )}
                      </td>
                      <td className="px-4 py-2">
                        {!k.revokedAt && (
                          <button
                            onClick={() => handleRevoke(k.id)}
                            className="text-xs text-red-600 hover:text-red-700 dark:text-red-400"
                          >
                            Revoke
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {tab === "logs" && (
        <div className="rounded-2xl border border-zinc-200 bg-white shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
          <div className="border-b border-zinc-100 p-4 dark:border-zinc-800">
            <h2 className="text-sm font-semibold text-zinc-700 dark:text-zinc-300">Access Logs (last 50)</h2>
          </div>
          {logs.length === 0 ? (
            <p className="p-4 text-sm text-zinc-400">No access logs yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b border-zinc-100 text-xs text-zinc-500 dark:border-zinc-800 dark:text-zinc-400">
                    <th className="px-4 py-2">Time</th>
                    <th className="px-4 py-2">Admin</th>
                    <th className="px-4 py-2">Key</th>
                    <th className="px-4 py-2">Tool</th>
                    <th className="px-4 py-2">Params</th>
                  </tr>
                </thead>
                <tbody>
                  {logs.map((l) => (
                    <tr key={l.id} className="border-b border-zinc-50 dark:border-zinc-800/50">
                      <td className="px-4 py-2 text-xs text-zinc-500">{fmt(l.createdAt)}</td>
                      <td className="px-4 py-2 text-xs text-zinc-500">{l.adminEmail}</td>
                      <td className="px-4 py-2 text-xs text-zinc-500">{l.keyName}</td>
                      <td className="px-4 py-2">
                        <code className="rounded bg-zinc-100 px-1.5 py-0.5 text-xs dark:bg-zinc-800">{l.tool}</code>
                      </td>
                      <td className="max-w-xs truncate px-4 py-2 text-xs text-zinc-500">
                        {JSON.stringify(l.params)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {tab === "setup" && (
        <div className="space-y-6">
          {/* Quick start */}
          <div className="rounded-2xl border border-zinc-200 bg-white p-5 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
            <h2 className="mb-3 text-sm font-semibold text-zinc-700 dark:text-zinc-300">Quick Start</h2>
            <ol className="space-y-2 text-sm text-zinc-600 dark:text-zinc-400">
              <li><span className="mr-2 inline-flex h-5 w-5 items-center justify-center rounded-full bg-indigo-100 text-xs font-bold text-indigo-700 dark:bg-indigo-900/40 dark:text-indigo-300">1</span>Generate an API key in the <button onClick={() => setTab("keys")} className="font-medium text-indigo-600 underline dark:text-indigo-400">API Keys</button> tab</li>
              <li><span className="mr-2 inline-flex h-5 w-5 items-center justify-center rounded-full bg-indigo-100 text-xs font-bold text-indigo-700 dark:bg-indigo-900/40 dark:text-indigo-300">2</span>Copy the key (shown only once)</li>
              <li><span className="mr-2 inline-flex h-5 w-5 items-center justify-center rounded-full bg-indigo-100 text-xs font-bold text-indigo-700 dark:bg-indigo-900/40 dark:text-indigo-300">3</span>Add the config below to your AI client</li>
              <li><span className="mr-2 inline-flex h-5 w-5 items-center justify-center rounded-full bg-indigo-100 text-xs font-bold text-indigo-700 dark:bg-indigo-900/40 dark:text-indigo-300">4</span>Ask questions like &quot;Show me all paid orders this week&quot;</li>
            </ol>
          </div>

          {/* MCP Endpoint */}
          <div className="rounded-2xl border border-zinc-200 bg-white p-5 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
            <h2 className="mb-2 text-sm font-semibold text-zinc-700 dark:text-zinc-300">MCP Endpoint</h2>
            <div className="flex items-center gap-2">
              <code className="flex-1 rounded-lg bg-zinc-100 px-3 py-2 text-xs text-zinc-700 dark:bg-zinc-800 dark:text-zinc-300">
                {appUrl}/api/mcp
              </code>
              <button
                onClick={() => copyText(`${appUrl}/api/mcp`, "endpoint")}
                className="rounded-lg bg-zinc-200 px-2.5 py-2 text-xs text-zinc-600 hover:bg-zinc-300 dark:bg-zinc-700 dark:text-zinc-300 dark:hover:bg-zinc-600"
              >
                {copied === "endpoint" ? "Copied!" : "Copy"}
              </button>
            </div>
          </div>

          {/* Claude Desktop */}
          <SetupCard
            copied={copied} onCopy={copyText}
            title="Claude Desktop"
            description="Edit your Claude Desktop config file and add the MCP server entry."
            steps={[
              <>Open Claude Desktop &rarr; Settings &rarr; Developer &rarr; Edit Config</>,
              <>Or edit the file directly:
                <code className="mt-1 block rounded bg-zinc-100 px-2 py-1 text-xs dark:bg-zinc-800">
                  macOS: ~/Library/Application Support/Claude/claude_desktop_config.json
                </code>
                <code className="mt-1 block rounded bg-zinc-100 px-2 py-1 text-xs dark:bg-zinc-800">
                  Windows: %APPDATA%\Claude\claude_desktop_config.json
                </code>
              </>,
              <>Add the config below, save, and restart Claude Desktop</>,
            ]}
            config={JSON.stringify({
              mcpServers: {
                "guestbox-orders": {
                  url: `${appUrl}/api/mcp`,
                  headers: {
                    Authorization: "Bearer YOUR_API_KEY",
                  },
                },
              },
            }, null, 2)}
          />

          {/* Claude.ai */}
          <SetupCard
            copied={copied} onCopy={copyText}
            title="Claude.ai (Web)"
            description="Connect as a custom connector on claude.ai. OAuth login is handled automatically — no API key needed."
            steps={[
              <>Go to claude.ai &rarr; Settings &rarr; Integrations (or search &quot;Plugins&quot;)</>,
              <>Click <strong>Add</strong> &rarr; <strong>Add custom connector</strong></>,
              <>Paste the server URL below and click <strong>Continue</strong></>,
              <>Claude.ai will redirect you to the GuestBox admin login page</>,
              <>Sign in with your admin email and password to authorize access</>,
              <>Done! An API key is created automatically and shown in the API Keys tab</>,
            ]}
            config={`${appUrl}/api/mcp`}
            note="OAuth authentication is built in. Claude.ai handles the token exchange automatically after you log in. The auto-created key can be revoked from the API Keys tab at any time."
          />

          {/* ChatGPT */}
          <SetupCard
            copied={copied} onCopy={copyText}
            title="ChatGPT (Custom GPT with Actions)"
            description="Add as an Action in a Custom GPT using the OpenAPI schema approach."
            steps={[
              <>Go to ChatGPT &rarr; Explore GPTs &rarr; Create a GPT</>,
              <>Click &quot;Configure&quot; &rarr; scroll to &quot;Actions&quot; &rarr; &quot;Create new action&quot;</>,
              <>Set Authentication: API Key, Auth Type: Bearer, paste your API key</>,
              <>In the schema editor, paste the OpenAPI spec below</>,
              <>Save and test with: &quot;Search for recent paid orders&quot;</>,
            ]}
            config={JSON.stringify({
              openapi: "3.1.0",
              info: { title: "GuestBox Orders MCP", version: "1.0.0" },
              servers: [{ url: `${appUrl}` }],
              paths: {
                "/api/mcp": {
                  post: {
                    operationId: "mcpCall",
                    summary: "MCP JSON-RPC endpoint for order queries",
                    requestBody: {
                      required: true,
                      content: {
                        "application/json": {
                          schema: {
                            type: "object",
                            properties: {
                              jsonrpc: { type: "string", enum: ["2.0"] },
                              method: { type: "string" },
                              params: { type: "object" },
                              id: { type: "integer" },
                            },
                            required: ["jsonrpc", "method", "id"],
                          },
                        },
                      },
                    },
                    responses: {
                      "200": { description: "JSON-RPC response" },
                    },
                  },
                },
              },
            }, null, 2)}
            note="ChatGPT doesn't natively support MCP yet. This uses the Actions/OpenAPI approach. For full MCP support, use Claude Desktop or any MCP-compatible client."
          />

          {/* Cursor / VS Code */}
          <SetupCard
            copied={copied} onCopy={copyText}
            title="Cursor / VS Code (Claude Code, Cline, etc.)"
            description="Add to your IDE's MCP settings file."
            steps={[
              <>Open your project&apos;s <code className="rounded bg-zinc-100 px-1.5 py-0.5 text-xs dark:bg-zinc-800">.cursor/mcp.json</code> or <code className="rounded bg-zinc-100 px-1.5 py-0.5 text-xs dark:bg-zinc-800">.vscode/mcp.json</code></>,
              <>Add the config below and save</>,
              <>The MCP tools will be available in your AI assistant</>,
            ]}
            config={JSON.stringify({
              mcpServers: {
                "guestbox-orders": {
                  url: `${appUrl}/api/mcp`,
                  headers: {
                    Authorization: "Bearer YOUR_API_KEY",
                  },
                },
              },
            }, null, 2)}
          />

          {/* Available tools */}
          <div className="rounded-2xl border border-zinc-200 bg-white p-5 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
            <h2 className="mb-3 text-sm font-semibold text-zinc-700 dark:text-zinc-300">Available Tools</h2>
            <div className="space-y-3">
              <ToolDoc
                name="search_orders"
                description="Search orders by customer name, email, phone, or order ID"
                params="query (string), status (pending|paid|failed), limit (1-50)"
                example={'"Find all paid orders from john@example.com"'}
              />
              <ToolDoc
                name="get_order"
                description="Get full order details by ID - customer info, pricing, timeline, notes"
                params="orderId (UUID)"
                example={'"Show me the details for order 4b04c41f-..."'}
              />
              <ToolDoc
                name="get_order_stats"
                description="Summary stats for a time period - total orders, revenue, status breakdown"
                params="days (1-365, default 30)"
                example={'"How many paid orders this week? Total revenue?"'}
              />
            </div>
          </div>

          {/* Security note */}
          <div className="rounded-2xl border border-amber-200 bg-amber-50 p-4 dark:border-amber-800 dark:bg-amber-900/20">
            <h3 className="mb-1 text-sm font-semibold text-amber-800 dark:text-amber-300">Security Note</h3>
            <ul className="space-y-1 text-xs text-amber-700 dark:text-amber-400">
              <li>MCP responses contain customer PII (email, phone, address). Do not share AI conversations that contain order data.</li>
              <li>API keys are hashed (SHA-256) in the database — the plaintext is only shown once at creation.</li>
              <li>All tool calls are logged in the Access Logs tab with the admin, tool, and parameters.</li>
              <li>Keys are rate-limited to 60 requests/minute. Revoke any key immediately if compromised.</li>
              <li>Sensitive data (card numbers, auth.net IDs, Zoho payloads) is never returned by any tool.</li>
            </ul>
          </div>
        </div>
      )}
    </>
  );
}

function SetupCard({ title, description, steps, config, note, copied, onCopy }: {
  title: string;
  description: string;
  steps: React.ReactNode[];
  config?: string;
  note?: string;
  copied: string | null;
  onCopy: (text: string, id: string) => void;
}) {
  return (
    <div className="rounded-2xl border border-zinc-200 bg-white p-5 shadow-sm dark:border-zinc-800 dark:bg-zinc-900">
      <h2 className="mb-1 text-sm font-semibold text-zinc-700 dark:text-zinc-300">{title}</h2>
      <p className="mb-3 text-xs text-zinc-500 dark:text-zinc-400">{description}</p>
      <ol className="mb-3 list-inside list-decimal space-y-1.5 text-sm text-zinc-600 dark:text-zinc-400">
        {steps.map((s, i) => <li key={i}>{s}</li>)}
      </ol>
      {config && (
        <div className="relative">
          <pre className="overflow-x-auto rounded-lg bg-zinc-900 p-4 text-xs text-green-400 dark:bg-zinc-950">
            {config}
          </pre>
          <button
            onClick={() => onCopy(config, `card-${title}`)}
            className="absolute right-2 top-2 rounded bg-zinc-700 px-2 py-1 text-xs text-zinc-300 hover:bg-zinc-600"
          >
            {copied === `card-${title}` ? "Copied!" : "Copy"}
          </button>
        </div>
      )}
      {note && (
        <p className="mt-3 text-xs text-zinc-500 italic dark:text-zinc-400">{note}</p>
      )}
    </div>
  );
}

function ToolDoc({ name, description, params, example }: {
  name: string;
  description: string;
  params: string;
  example: string;
}) {
  return (
    <div className="rounded-lg border border-zinc-100 p-3 dark:border-zinc-800">
      <code className="text-sm font-semibold text-indigo-600 dark:text-indigo-400">{name}</code>
      <p className="mt-0.5 text-xs text-zinc-600 dark:text-zinc-400">{description}</p>
      <p className="mt-1 text-xs text-zinc-500">
        <span className="font-medium">Params:</span> {params}
      </p>
      <p className="mt-0.5 text-xs text-zinc-500">
        <span className="font-medium">Try:</span> {example}
      </p>
    </div>
  );
}
