/**
 * Places ONE real outbound call whose audio is handled by the phone agent (/api/voice/answer).
 * The call is real and billed. It goes through the Vobiz MCP Server's make_call tool, so its
 * guardrails apply: only TO_NUMBER is allowed, only PUBLIC_URL's host may serve call XML.
 *
 *   npm run call -- --from +91XXXXXXXXXX --to +91YYYYYYYYYY --yes
 *
 * Needs VOBIZ_AUTH_ID, VOBIZ_AUTH_TOKEN and PUBLIC_URL (env, .env.local or .env).
 */
import { randomUUID } from "node:crypto";
import { parseArgs } from "node:util";
import { createMCPClient } from "@ai-sdk/mcp";
import { StdioMCPTransport } from "@ai-sdk/mcp/mcp-stdio";
import { VOBIZ_MCP_VERSION, voiceConfigFromEnv } from "../lib/config";

for (const file of [".env.local", ".env"]) {
  try {
    process.loadEnvFile(file);
  } catch {
    /* file not present */
  }
}

const E164 = /^\+[1-9]\d{6,14}$/;

async function main() {
  const { values } = parseArgs({
    options: { from: { type: "string" }, to: { type: "string" }, yes: { type: "boolean", default: false } },
  });
  const { from, to } = values;
  if (!from || !to || !E164.test(from) || !E164.test(to)) {
    throw new Error("Usage: npm run call -- --from +<your Vobiz number> --to +<destination> --yes (E.164)");
  }
  const { VOBIZ_AUTH_ID, VOBIZ_AUTH_TOKEN } = process.env;
  if (!VOBIZ_AUTH_ID || !VOBIZ_AUTH_TOKEN) throw new Error("Set VOBIZ_AUTH_ID and VOBIZ_AUTH_TOKEN.");
  // Same checks the voice routes use: PUBLIC_URL must be https (or localhost).
  const { publicUrl } = voiceConfigFromEnv({ ...process.env, VOBIZ_WEBHOOK_SIGNATURE: "verify_if_present" });
  const host = new URL(publicUrl).hostname;
  const answerUrl = `${publicUrl}/api/voice/answer`;

  console.log(`About to call ${to} from ${from}. The phone agent at ${answerUrl} will talk to them.`);
  if (!values.yes) {
    console.log("This is a real, billed call. Re-run with --yes to place it.");
    return;
  }

  const mcp = await createMCPClient({
    transport: new StdioMCPTransport({
      command: process.platform === "win32" ? "npx.cmd" : "npx",
      args: ["-y", `@vobiz/mcp@${VOBIZ_MCP_VERSION}`],
      stderr: "ignore",
      env: {
        VOBIZ_AUTH_ID,
        VOBIZ_AUTH_TOKEN,
        VOBIZ_ENABLE_CALLS: "true",
        VOBIZ_ALLOWED_DESTINATIONS: to,
        VOBIZ_ALLOWED_URL_HOSTS: host,
        VOBIZ_MAX_CALLS_PER_HOUR: "3",
        VOBIZ_MAX_CALL_DURATION_SEC: process.env.VOBIZ_MAX_CALL_DURATION_SEC ?? "300",
      },
    }),
  });
  try {
    const res = await mcp.callTool({
      name: "make_call",
      arguments: {
        from,
        to,
        answer_url: answerUrl,
        hangup_url: `${publicUrl}/api/voice/hangup`,
        confirm: true,
        idempotency_key: randomUUID(),
      },
    });
    const content = (res.content ?? []) as Array<{ type: string; text?: string }>;
    const text = content.map((c) => c.text ?? "").join("\n");
    if (res.isError) throw new Error(text.slice(0, 500));
    console.log(text.slice(0, 1000));
    console.log("Queued. Watch the `npm run dev` log for [voice] lines as the call is answered.");
  } finally {
    await mcp.close();
  }
}

main().catch((err) => {
  console.error(`FAIL: ${err instanceof Error ? err.message : String(err)}`);
  process.exit(1);
});
