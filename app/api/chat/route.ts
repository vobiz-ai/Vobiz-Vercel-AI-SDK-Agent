import {
  convertToModelMessages,
  createUIMessageStreamResponse,
  isStepCount,
  streamText,
  toUIMessageStream,
  type UIMessage,
} from "ai";
import { ConfigError } from "@/lib/config";
import { getModel } from "@/lib/model";
import { SYSTEM_PROMPT } from "@/lib/prompt";
import { createVobizMCPClient } from "@/lib/vobiz-mcp";

// MCP and the model run on the Node.js runtime. Allow multi-step tool use to finish.
export const runtime = "nodejs";
export const maxDuration = 60;

export async function POST(req: Request) {
  const { messages }: { messages: UIMessage[] } = await req.json();

  let mcp: Awaited<ReturnType<typeof createVobizMCPClient>>;
  let model: ReturnType<typeof getModel>;
  try {
    model = getModel();
    mcp = await createVobizMCPClient();
  } catch (err) {
    const message = err instanceof ConfigError ? err.message : "Could not connect to the Vobiz MCP Server.";
    console.error("[chat]", err instanceof Error ? err.message : err);
    return Response.json({ error: message }, { status: err instanceof ConfigError ? 500 : 502 });
  }

  let closed = false;
  const close = async () => {
    if (closed) return;
    closed = true;
    await mcp.close().catch(() => {});
  };

  try {
    const tools = await mcp.tools();
    const result = streamText({
      model,
      instructions: SYSTEM_PROMPT,
      messages: await convertToModelMessages(messages),
      tools,
      stopWhen: isStepCount(8),
      abortSignal: req.signal,
      onEnd: close,
      onAbort: close,
      onError: async ({ error }) => {
        console.error("[chat]", error instanceof Error ? error.message : error);
        await close();
      },
    });
    return createUIMessageStreamResponse({
      stream: toUIMessageStream({
        stream: result.stream,
        // Show the real error while developing; keep details server-side in production.
        onError: (error) =>
          process.env.NODE_ENV === "development" && error instanceof Error ? error.message : "An error occurred.",
      }),
    });
  } catch (err) {
    await close();
    throw err;
  }
}
