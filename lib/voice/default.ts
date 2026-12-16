import { voiceConfigFromEnv } from "../config";
import { getModel } from "../model";
import { resetSharedVobizMCPClient, sharedReadOnlyTools } from "../vobiz-mcp";
import { createVoiceHandlers } from "./handlers";
import { CallMemory } from "./memory";
import { NonceCache } from "./signature";

/**
 * The handlers the /api/voice routes use: read-only Vobiz MCP tools, the model from AI_MODEL, and
 * in-process memory. Kept on globalThis so `next dev` reloads don't drop live calls.
 */
const g = globalThis as unknown as { __vobizVoice?: ReturnType<typeof createVoiceHandlers> };

export const voice = (g.__vobizVoice ??= createVoiceHandlers({
  config: () => voiceConfigFromEnv(process.env),
  model: () => getModel(),
  tools: async () => {
    try {
      return await sharedReadOnlyTools();
    } catch (err) {
      await resetSharedVobizMCPClient();
      throw err;
    }
  },
  memory: new CallMemory(),
  nonces: new NonceCache(),
}));
