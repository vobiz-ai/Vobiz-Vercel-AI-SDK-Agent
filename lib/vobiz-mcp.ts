import { createMCPClient, type ListToolsResult, type MCPClient } from "@ai-sdk/mcp";
import { mcpConfigFromEnv } from "./config";

/**
 * Connects to the Vobiz MCP Server.
 * Close the client when you are done with it (for a chat request: when the response has finished).
 */
export async function createVobizMCPClient(env = process.env): Promise<MCPClient> {
  const cfg = mcpConfigFromEnv(env);
  if (cfg.transport === "http") {
    return createMCPClient({
      transport: { type: "http", url: cfg.url, redirect: "error" },
    });
  }
  // Loaded lazily: the stdio transport spawns a local process and is never used on Vercel.
  const { StdioMCPTransport } = await import("@ai-sdk/mcp/mcp-stdio");
  return createMCPClient({
    transport: new StdioMCPTransport({ command: cfg.command, args: cfg.args, env: cfg.env, stderr: "ignore" }),
  });
}

/** Keeps only tools the server marks read-only (MCP annotation readOnlyHint: true). */
export async function readOnlyTools(mcp: MCPClient) {
  const tools: ListToolsResult["tools"] = [];
  let cursor: string | undefined;
  for (let page = 0; page < 20; page++) {
    const res = await mcp.listTools(cursor ? { params: { cursor } } : undefined);
    tools.push(...res.tools.filter((t) => t.annotations?.readOnlyHint === true));
    cursor = res.nextCursor;
    if (!cursor) break;
  }
  return mcp.toolsFromDefinitions({ tools });
}

/**
 * One MCP client per server process for the phone agent, so a call turn doesn't pay for a new
 * connection (or a new `npx` process) every time. Reset on failure so the next turn reconnects.
 */
let shared: Promise<{ client: MCPClient; tools: Awaited<ReturnType<typeof readOnlyTools>> }> | undefined;

export function sharedReadOnlyTools() {
  shared ??= (async () => {
    const client = await createVobizMCPClient();
    return { client, tools: await readOnlyTools(client) };
  })().catch((err) => {
    shared = undefined;
    throw err;
  });
  return shared.then((s) => s.tools);
}

export async function resetSharedVobizMCPClient() {
  const s = shared;
  shared = undefined;
  if (s) await s.then((x) => x.client.close()).catch(() => {});
}
