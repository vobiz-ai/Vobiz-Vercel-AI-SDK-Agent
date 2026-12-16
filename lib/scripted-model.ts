import type { LanguageModel } from "ai";
import { MockLanguageModelV4 } from "ai/test";

/**
 * A fake model for trying the phone agent without an LLM key (AI_MODEL=scripted, local only).
 * Turn 1 of every request calls get_account_balance; turn 2 reads the result back.
 * It supports generateText (phone agent, smoke test), not the streaming chat page.
 */
export function scriptedModel(): LanguageModel {
  const usage = {
    inputTokens: { total: 0, noCache: 0, cacheRead: undefined, cacheWrite: undefined },
    outputTokens: { total: 0, text: 0, reasoning: undefined },
  };
  return new MockLanguageModelV4({
    provider: "scripted",
    modelId: "scripted",
    doGenerate: async ({ prompt }) => {
      const last = prompt[prompt.length - 1];
      if (last?.role === "tool") {
        const part = last.content.find((p) => p.type === "tool-result");
        const out = part && "output" in part ? part.output : undefined;
        const found = findBalance(out && "value" in out ? out.value : undefined);
        const answer = found
          ? `Your Vobiz balance is ${found.balance} ${found.currency}.`
          : "I checked your Vobiz account, but I couldn't read the balance.";
        return {
          content: [{ type: "text", text: `(scripted) ${answer}` }],
          finishReason: { unified: "stop", raw: undefined },
          usage,
          warnings: [],
        };
      }
      return {
        content: [{ type: "tool-call", toolCallId: `call-${Date.now()}`, toolName: "get_account_balance", input: "{}" }],
        finishReason: { unified: "tool-calls", raw: undefined },
        usage,
        warnings: [],
      };
    },
  });
}

/** Finds the first { balance, currency } pair in a tool result (MCP text content holds JSON). */
function findBalance(value: unknown, depth = 0): { balance: string; currency: string } | undefined {
  if (depth > 6 || value == null) return undefined;
  if (typeof value === "string") {
    try {
      return findBalance(JSON.parse(value), depth + 1);
    } catch {
      return undefined;
    }
  }
  if (Array.isArray(value)) {
    for (const v of value) {
      const f = findBalance(v, depth + 1);
      if (f) return f;
    }
    return undefined;
  }
  if (typeof value === "object") {
    const o = value as Record<string, unknown>;
    if (o.balance !== undefined && typeof o.currency === "string") return { balance: String(o.balance), currency: o.currency };
    for (const v of Object.values(o)) {
      const f = findBalance(v, depth + 1);
      if (f) return f;
    }
  }
  return undefined;
}
