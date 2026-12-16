/**
 * Reads the app's settings from environment variables. Pure functions, so they are easy to test.
 */

/** The @vobiz/mcp version this example is tested with. */
export const VOBIZ_MCP_VERSION = "1.4.3";

export const DEFAULT_MODEL = "gpt-5.4-mini";

type Env = Record<string, string | undefined>;

export type ModelConfig =
  | { provider: "openai"; modelId: string }
  | { provider: "gateway"; modelId: string }
  | { provider: "scripted"; modelId: "scripted" };

export type McpConfig =
  | { transport: "http"; url: string }
  | { transport: "stdio"; command: string; args: string[]; env: Record<string, string> };

export class ConfigError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ConfigError";
  }
}

const clean = (v: string | undefined) => (v ?? "").trim();

/**
 * AI_MODEL picks the model.
 * - "provider/model" (for example "openai/gpt-5.4-mini") goes through Vercel AI Gateway.
 * - A bare model ID (for example "gpt-5.4-mini") goes straight to OpenAI with OPENAI_API_KEY.
 * - "scripted" is a fake model for trying the phone agent without an LLM key (not in production).
 */
export function modelConfigFromEnv(env: Env): ModelConfig {
  const modelId = clean(env.AI_MODEL) || DEFAULT_MODEL;
  if (modelId === "scripted") {
    if (env.NODE_ENV === "production") throw new ConfigError('AI_MODEL "scripted" is for local testing only.');
    return { provider: "scripted", modelId };
  }
  if (modelId.includes("/")) {
    // On Vercel the gateway authenticates with OIDC, so a key is only needed elsewhere.
    if (!clean(env.AI_GATEWAY_API_KEY) && !clean(env.VERCEL)) {
      throw new ConfigError(`AI_MODEL "${modelId}" uses Vercel AI Gateway: set AI_GATEWAY_API_KEY.`);
    }
    return { provider: "gateway", modelId };
  }
  if (!clean(env.OPENAI_API_KEY)) {
    throw new ConfigError(`AI_MODEL "${modelId}" uses OpenAI: set OPENAI_API_KEY.`);
  }
  return { provider: "openai", modelId };
}

/** Variables forwarded to the local `@vobiz/mcp` process. Everything else stays in this app. */
const FORWARDED_PREFIX = "VOBIZ_";
const NOT_FORWARDED = new Set(["VOBIZ_MCP_URL"]);

/**
 * VOBIZ_MCP_URL set -> Streamable HTTP to a `@vobiz/mcp http` server you run (works on Vercel).
 * Otherwise -> start `npx -y @vobiz/mcp` over stdio (local development only).
 */
export function mcpConfigFromEnv(env: Env): McpConfig {
  const url = clean(env.VOBIZ_MCP_URL);
  if (url) {
    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      throw new ConfigError("VOBIZ_MCP_URL is not a valid URL.");
    }
    const local = ["localhost", "127.0.0.1", "[::1]"].includes(parsed.hostname);
    if (parsed.protocol !== "https:" && !local) {
      throw new ConfigError("VOBIZ_MCP_URL must use https (http is accepted for localhost only).");
    }
    if (!/\/mcp\/[A-Za-z0-9_-]{32,128}\/?$/.test(parsed.pathname)) {
      throw new ConfigError("VOBIZ_MCP_URL must end in /mcp/<VOBIZ_HTTP_SECRET> (32-128 characters).");
    }
    return { transport: "http", url: parsed.toString() };
  }

  if (clean(env.VERCEL)) {
    throw new ConfigError(
      "On Vercel, set VOBIZ_MCP_URL to your `@vobiz/mcp http` endpoint. The local stdio server can't run there.",
    );
  }
  if (!clean(env.VOBIZ_AUTH_ID) || !clean(env.VOBIZ_AUTH_TOKEN)) {
    throw new ConfigError("Set VOBIZ_AUTH_ID and VOBIZ_AUTH_TOKEN (or VOBIZ_MCP_URL).");
  }

  const childEnv: Record<string, string> = {};
  for (const [key, value] of Object.entries(env)) {
    if (key.startsWith(FORWARDED_PREFIX) && !NOT_FORWARDED.has(key) && value !== undefined) {
      childEnv[key] = value;
    }
  }
  return {
    transport: "stdio",
    command: process.platform === "win32" ? "npx.cmd" : "npx",
    args: ["-y", `@vobiz/mcp@${VOBIZ_MCP_VERSION}`],
    env: childEnv,
  };
}

/** Hides the path secret when a URL is logged or shown. */
export function redactMcpUrl(url: string): string {
  return url.replace(/\/mcp\/[^/?#]+/, "/mcp/***");
}

export interface VoiceConfig {
  /** Public https base URL Vobiz uses to reach this app, without a trailing slash. */
  publicUrl: string;
  language: string;
  greeting: string;
  maxTurns: number;
  /**
   * "require": reject unsigned or badly signed webhooks (default).
   * "verify_if_present": reject bad signatures, accept unsigned ones.
   * "off": no checks, local curl testing only.
   */
  signature: "require" | "verify_if_present" | "off";
  authToken: string;
}

/** Settings for the phone agent routes under /api/voice. */
export function voiceConfigFromEnv(env: Env): VoiceConfig {
  const raw = clean(env.PUBLIC_URL);
  if (!raw) throw new ConfigError("Set PUBLIC_URL to the public https URL of this app (for example your tunnel URL).");
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    throw new ConfigError("PUBLIC_URL is not a valid URL.");
  }
  const local = ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
  if (url.protocol !== "https:" && !local) throw new ConfigError("PUBLIC_URL must use https.");

  const signature = clean(env.VOBIZ_WEBHOOK_SIGNATURE) || "require";
  if (signature !== "require" && signature !== "verify_if_present" && signature !== "off") {
    throw new ConfigError('VOBIZ_WEBHOOK_SIGNATURE must be "require", "verify_if_present" or "off".');
  }
  if (signature === "off" && env.NODE_ENV === "production") {
    throw new ConfigError("VOBIZ_WEBHOOK_SIGNATURE=off is for local testing only.");
  }
  const authToken = clean(env.VOBIZ_AUTH_TOKEN);
  if (signature !== "off" && !authToken) {
    throw new ConfigError("Set VOBIZ_AUTH_TOKEN so the phone agent can verify Vobiz webhook signatures.");
  }

  const maxTurns = Number.parseInt(clean(env.VOICE_MAX_TURNS) || "10", 10);
  return {
    publicUrl: `${url.origin}${url.pathname.replace(/\/+$/, "")}`,
    language: clean(env.VOICE_LANGUAGE) || "en-US",
    greeting: clean(env.VOICE_GREETING) || "Hi, this is your Vobiz assistant. How can I help?",
    maxTurns: Number.isFinite(maxTurns) && maxTurns > 0 ? maxTurns : 10,
    signature,
    authToken,
  };
}
