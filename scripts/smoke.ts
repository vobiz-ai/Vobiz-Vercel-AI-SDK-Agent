/**
 * Live check, read-only. Skips (exit 0) when credentials are missing.
 *   1. Connects to the Vobiz MCP Server (stdio, or VOBIZ_MCP_URL) and calls get_account_balance.
 *   2. If a model is configured, asks the agent "What is my Vobiz account balance?".
 * Run: npm run smoke   (reads .env.local / .env if present)
 */
import { generateText, isStepCount } from "ai";
import { ConfigError, mcpConfigFromEnv, modelConfigFromEnv, redactMcpUrl } from "../lib/config";
import { getModel } from "../lib/model";
import { SYSTEM_PROMPT } from "../lib/prompt";
import { createVobizMCPClient, readOnlyTools } from "../lib/vobiz-mcp";

for (const file of [".env.local", ".env"]) {
  try {
    process.loadEnvFile(file);
  } catch {
    /* file not present */
  }
}

async function main() {
  let mcpCfg;
  try {
    mcpCfg = mcpConfigFromEnv(process.env);
  } catch (err) {
    if (err instanceof ConfigError) {
      console.log(`SKIP: ${err.message}`);
      return;
    }
    throw err;
  }
  console.log(`MCP transport: ${mcpCfg.transport}${mcpCfg.transport === "http" ? ` (${redactMcpUrl(mcpCfg.url)})` : ""}`);

  const mcp = await createVobizMCPClient();
  try {
    const tools = await mcp.tools();
    const names = Object.keys(tools);
    console.log(`Tools offered: ${names.length} (phone agent uses ${Object.keys(await readOnlyTools(mcp)).length} read-only)`);
    if (!names.includes("get_account_balance")) throw new Error("get_account_balance is not offered");

    const balance = await mcp.callTool({ name: "get_account_balance", arguments: {} });
    if (balance.isError) throw new Error(`get_account_balance failed: ${JSON.stringify(balance.content).slice(0, 300)}`);
    console.log("get_account_balance: OK");

    try {
      modelConfigFromEnv(process.env);
    } catch (err) {
      if (err instanceof ConfigError) {
        console.log(`SKIP agent turn: ${err.message}`);
        return;
      }
      throw err;
    }
    const { text, steps } = await generateText({
      model: getModel(),
      instructions: SYSTEM_PROMPT,
      prompt: "What is my Vobiz account balance?",
      tools,
      stopWhen: isStepCount(5),
    });
    const used = steps.flatMap((s) => s.toolCalls.map((c) => c.toolName));
    console.log(`Agent tools used: ${used.join(", ") || "(none)"}`);
    console.log(`Agent answer: ${text}`);
  } finally {
    await mcp.close();
  }
}

main().catch((err) => {
  console.error(`FAIL: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
