import { createMCPClient, type MCPClient } from "@ai-sdk/mcp";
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
