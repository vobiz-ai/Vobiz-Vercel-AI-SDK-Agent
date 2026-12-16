import { describe, expect, it } from "vitest";
import {
  ConfigError,
  DEFAULT_MODEL,
  VOBIZ_MCP_VERSION,
  mcpConfigFromEnv,
  modelConfigFromEnv,
  redactMcpUrl,
} from "../lib/config";

const SECRET = "a".repeat(48);
const creds = { VOBIZ_AUTH_ID: "MA_XXXXXXXX", VOBIZ_AUTH_TOKEN: "YOUR_AUTH_TOKEN" };

describe("modelConfigFromEnv", () => {
  it("defaults to OpenAI with the default model", () => {
    expect(modelConfigFromEnv({ OPENAI_API_KEY: "sk-test" })).toEqual({ provider: "openai", modelId: DEFAULT_MODEL });
  });

  it("uses AI Gateway for provider/model IDs", () => {
    expect(modelConfigFromEnv({ AI_MODEL: "openai/gpt-5.4-mini", AI_GATEWAY_API_KEY: "k" })).toEqual({
      provider: "gateway",
      modelId: "openai/gpt-5.4-mini",
    });
  });

  it("accepts AI Gateway without a key on Vercel (OIDC)", () => {
    expect(modelConfigFromEnv({ AI_MODEL: "openai/gpt-5.4-mini", VERCEL: "1" }).provider).toBe("gateway");
  });

  it("offers a scripted model for local testing only", () => {
    expect(modelConfigFromEnv({ AI_MODEL: "scripted" }).provider).toBe("scripted");
    expect(() => modelConfigFromEnv({ AI_MODEL: "scripted", NODE_ENV: "production" })).toThrow(/local/);
  });

  it("explains a missing key", () => {
    expect(() => modelConfigFromEnv({})).toThrow(/OPENAI_API_KEY/);
    expect(() => modelConfigFromEnv({ AI_MODEL: "openai/gpt-5.4-mini" })).toThrow(/AI_GATEWAY_API_KEY/);
  });
});

describe("mcpConfigFromEnv", () => {
  it("uses Streamable HTTP when VOBIZ_MCP_URL is set", () => {
    const url = `https://mcp.example.com/mcp/${SECRET}`;
    expect(mcpConfigFromEnv({ VOBIZ_MCP_URL: url, VERCEL: "1" })).toEqual({ transport: "http", url });
  });

  it("allows plain http only for localhost", () => {
    expect(mcpConfigFromEnv({ VOBIZ_MCP_URL: `http://localhost:3001/mcp/${SECRET}` }).transport).toBe("http");
    expect(() => mcpConfigFromEnv({ VOBIZ_MCP_URL: `http://mcp.example.com/mcp/${SECRET}` })).toThrow(/https/);
  });

  it("rejects a URL without the path secret", () => {
    expect(() => mcpConfigFromEnv({ VOBIZ_MCP_URL: "https://mcp.example.com/mcp" })).toThrow(ConfigError);
    expect(() => mcpConfigFromEnv({ VOBIZ_MCP_URL: "https://mcp.example.com/mcp/short" })).toThrow(/32-128/);
    expect(() => mcpConfigFromEnv({ VOBIZ_MCP_URL: "not a url" })).toThrow(/valid URL/);
  });

  it("refuses stdio on Vercel", () => {
    expect(() => mcpConfigFromEnv({ ...creds, VERCEL: "1" })).toThrow(/VOBIZ_MCP_URL/);
  });

  it("needs credentials for stdio", () => {
    expect(() => mcpConfigFromEnv({})).toThrow(/VOBIZ_AUTH_ID/);
  });

  it("starts the pinned @vobiz/mcp over stdio and forwards only VOBIZ_ variables", () => {
    const cfg = mcpConfigFromEnv({ ...creds, VOBIZ_ENABLE_CALLS: "false", OPENAI_API_KEY: "sk-test", PATH: "/bin" });
    expect(cfg.transport).toBe("stdio");
    if (cfg.transport !== "stdio") return;
    expect(cfg.args).toEqual(["-y", `@vobiz/mcp@${VOBIZ_MCP_VERSION}`]);
    expect(cfg.env).toEqual({ ...creds, VOBIZ_ENABLE_CALLS: "false" });
  });
});

describe("redactMcpUrl", () => {
  it("hides the path secret", () => {
    expect(redactMcpUrl(`https://mcp.example.com/mcp/${SECRET}`)).toBe("https://mcp.example.com/mcp/***");
  });
});
