import { tool, type ToolSet } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { XMLParser, XMLValidator } from "fast-xml-parser";
import { beforeEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { voiceConfigFromEnv, type VoiceConfig } from "../lib/config";
import { createVoiceHandlers } from "../lib/voice/handlers";
import { CallMemory } from "../lib/voice/memory";
import { NonceCache, signV2, signV3, verifyVobizSignature } from "../lib/voice/signature";
import { gatherXml, toSpeech } from "../lib/voice/xml";

const PUBLIC_URL = "https://agent.example.com";
const TOKEN = "test-auth-token";
const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: "" });

const usage = {
  inputTokens: { total: 1, noCache: 1, cacheRead: undefined, cacheWrite: undefined },
  outputTokens: { total: 1, text: 1, reasoning: undefined },
};
const text = (t: string) => ({ content: [{ type: "text" as const, text: t }], finishReason: { unified: "stop" as const, raw: undefined }, usage, warnings: [] });
const toolCall = (name: string) => ({
  content: [{ type: "tool-call" as const, toolCallId: `c-${name}`, toolName: name, input: "{}" }],
  finishReason: { unified: "tool-calls" as const, raw: undefined },
  usage,
  warnings: [],
});

function parse(body: string) {
  expect(XMLValidator.validate(body)).toBe(true);
  return parser.parse(body).Response;
}

function form(path: string, fields: Record<string, string>, headers: Record<string, string> = {}) {
  return new Request(`http://localhost:3000${path}`, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded", ...headers },
    body: new URLSearchParams(fields),
  });
}

function signed(path: string, fields: Record<string, string>, nonce: string) {
  const base = `${PUBLIC_URL}${path.split("?")[0]}`;
  return form(path, fields, { "X-Vobiz-Signature-V3": signV3(TOKEN, base, nonce), "X-Vobiz-Signature-V3-Nonce": nonce });
}

describe("phone agent routes", () => {
  let model: MockLanguageModelV4;
  let balanceCalls: number;
  let memory: CallMemory;
  let cfg: VoiceConfig;

  const make = () => {
    const tools: ToolSet = {
      get_account_balance: tool({
        description: "Balance",
        inputSchema: z.object({}),
        execute: async () => {
          balanceCalls++;
          return { balance: 1234.5, currency: "INR" };
        },
      }),
    };
    return createVoiceHandlers({ config: () => cfg, model: () => model, tools: async () => tools, memory, nonces: new NonceCache(), log: () => {} });
  };

  beforeEach(() => {
    balanceCalls = 0;
    memory = new CallMemory();
    cfg = voiceConfigFromEnv({ PUBLIC_URL, VOBIZ_AUTH_TOKEN: TOKEN, VOBIZ_WEBHOOK_SIGNATURE: "off", VOICE_MAX_TURNS: "3" });
    model = new MockLanguageModelV4({ doGenerate: [text("Hello.")] });
  });

  it("answer returns a speech Gather pointing at /api/voice/turn, then a Redirect", async () => {
    const res = await make().answer(form("/api/voice/answer", { CallUUID: "call-1", Direction: "inbound" }));
    expect(res.headers.get("content-type")).toContain("text/xml");
    const body = await res.text();
    const r = parse(body);
    expect(r.Gather).toMatchObject({
      inputType: "speech",
      action: `${PUBLIC_URL}/api/voice/turn`,
      method: "POST",
      language: "en-US",
      speechEndTimeout: "auto",
      executionTimeout: "15",
    });
    expect(r.Gather.timeout).toBeUndefined();
    expect(r.Gather.finishOnKey).toBeUndefined();
    expect(r.Gather.Speak["#text"]).toContain("Vobiz assistant");
    expect(r.Redirect["#text"]).toBe(`${PUBLIC_URL}/api/voice/answer?noinput=1`);
    // Gather comes before Redirect
    expect(body.indexOf("<Gather")).toBeLessThan(body.indexOf("<Redirect"));
  });

  it("turn runs the agent with tools and speaks the answer inside the next Gather", async () => {
    model = new MockLanguageModelV4({ doGenerate: [toolCall("get_account_balance"), text("Your **balance** is 1,234.50 rupees.")] });
    const res = await make().turn(form("/api/voice/turn", { CallUUID: "call-1", Speech: "What is my balance?", From: "+911234567890" }));
    const r = parse(await res.text());
    expect(balanceCalls).toBe(1);
    expect(r.Gather.Speak["#text"]).toBe("Your balance is 1,234.50 rupees.");
    expect(r.Gather.action).toBe(`${PUBLIC_URL}/api/voice/turn`);
    expect(model.doGenerateCalls[0].prompt[0]).toMatchObject({ role: "system" });
    expect(JSON.stringify(model.doGenerateCalls[0].prompt[0])).toContain("phone call");
  });

  it("keeps memory per CallUUID across turns", async () => {
    model = new MockLanguageModelV4({ doGenerate: [text("First answer."), text("Second answer."), text("Other call.")] });
    const h = make();
    await h.turn(form("/api/voice/turn", { CallUUID: "call-A", Speech: "my name is Asha" }));
    await h.turn(form("/api/voice/turn", { CallUUID: "call-A", Speech: "what is my name?" }));
    await h.turn(form("/api/voice/turn", { CallUUID: "call-B", Speech: "hello" }));

    const second = JSON.stringify(model.doGenerateCalls[1].prompt);
    expect(second).toContain("my name is Asha");
    expect(second).toContain("First answer.");
    const other = JSON.stringify(model.doGenerateCalls[2].prompt);
    expect(other).not.toContain("Asha");
    expect(memory.turns("call-A")).toBe(2);
  });

  it("hangs up on goodbye and clears memory", async () => {
    const h = make();
    await h.turn(form("/api/voice/turn", { CallUUID: "call-1", Speech: "hi" }));
    const r = parse(await (await h.turn(form("/api/voice/turn", { CallUUID: "call-1", Speech: "ok, goodbye" }))).text());
    expect(r.Hangup).toBeDefined();
    expect(r.Gather).toBeUndefined();
    expect(memory.turns("call-1")).toBe(0);
  });

  it("hangs up after VOICE_MAX_TURNS", async () => {
    model = new MockLanguageModelV4({ doGenerate: [text("a"), text("b"), text("c")] });
    const h = make();
    for (const s of ["one", "two", "three"]) await h.turn(form("/api/voice/turn", { CallUUID: "c", Speech: s }));
    const r = parse(await (await h.turn(form("/api/voice/turn", { CallUUID: "c", Speech: "four" }))).text());
    expect(r.Hangup).toBeDefined();
  });

  it("re-prompts on empty speech and hangs up after repeated silence", async () => {
    const h = make();
    expect(parse(await (await h.turn(form("/api/voice/turn", { CallUUID: "c", Speech: "" }))).text()).Gather).toBeDefined();
    expect(parse(await (await h.answer(form("/api/voice/answer?noinput=1", { CallUUID: "c" }))).text()).Gather).toBeDefined();
    expect(parse(await (await h.answer(form("/api/voice/answer?noinput=1", { CallUUID: "c" }))).text()).Gather).toBeDefined();
    expect(parse(await (await h.answer(form("/api/voice/answer?noinput=1", { CallUUID: "c" }))).text()).Hangup).toBeDefined();
  });

  it("apologises and keeps listening when the model fails", async () => {
    model = new MockLanguageModelV4({ doGenerate: async () => { throw new Error("model down"); } });
    const r = parse(await (await make().turn(form("/api/voice/turn", { CallUUID: "c", Speech: "hello" }))).text());
    expect(r.Gather.Speak["#text"]).toContain("trouble");
  });

  it("gives up on a slow turn before Vobiz's webhook timeout", async () => {
    const slow = createVoiceHandlers({
      config: () => cfg,
      model: () => model,
      tools: () => new Promise(() => {}),
      memory,
      nonces: new NonceCache(),
      turnTimeoutMs: 50,
      log: () => {},
    });
    const r = parse(await (await slow.turn(form("/api/voice/turn", { CallUUID: "c", Speech: "hello" }))).text());
    expect(r.Gather.Speak["#text"]).toContain("trouble");
    expect(memory.turns("c")).toBe(0);
  });

  it("hangup clears memory", async () => {
    const h = make();
    await h.turn(form("/api/voice/turn", { CallUUID: "c", Speech: "hello" }));
    const res = await h.hangup(form("/api/voice/hangup", { CallUUID: "c", HangupCause: "NORMAL_CLEARING" }));
    expect(res.status).toBe(200);
    expect(memory.turns("c")).toBe(0);
  });

  describe("signatures (require)", () => {
    beforeEach(() => {
      cfg = voiceConfigFromEnv({ PUBLIC_URL, VOBIZ_AUTH_TOKEN: TOKEN });
    });

    it("accepts a valid V3 signature over the public URL without query", async () => {
      const res = await make().answer(signed("/api/voice/answer?noinput=1", { CallUUID: "c" }, "12345678901234567890"));
      expect(res.status).toBe(200);
    });

    it("rejects unsigned, forged and replayed requests", async () => {
      const h = make();
      expect((await h.turn(form("/api/voice/turn", { CallUUID: "c", Speech: "hi" }))).status).toBe(401);
      const forged = form("/api/voice/turn", { CallUUID: "c", Speech: "hi" }, { "X-Vobiz-Signature-V3": "bad", "X-Vobiz-Signature-V3-Nonce": "1" });
      expect((await h.turn(forged)).status).toBe(401);
      expect((await h.answer(signed("/api/voice/answer", { CallUUID: "c" }, "999"))).status).toBe(200);
      expect((await h.answer(signed("/api/voice/answer", { CallUUID: "c" }, "999"))).status).toBe(401);
    });

    it("verify_if_present accepts unsigned but rejects bad signatures", async () => {
      cfg = voiceConfigFromEnv({ PUBLIC_URL, VOBIZ_AUTH_TOKEN: TOKEN, VOBIZ_WEBHOOK_SIGNATURE: "verify_if_present" });
      const h = make();
      expect((await h.answer(form("/api/voice/answer", { CallUUID: "c" }))).status).toBe(200);
      const forged = form("/api/voice/answer", { CallUUID: "c" }, { "X-Vobiz-Signature-V3": "bad", "X-Vobiz-Signature-V3-Nonce": "1" });
      expect((await h.answer(forged)).status).toBe(401);
    });
  });
});

describe("signature helpers", () => {
  it("accepts V2 as a fallback", () => {
    const base = `${PUBLIC_URL}/api/voice/turn`;
    const h = new Headers({ "X-Vobiz-Signature-V2": signV2(TOKEN, base, "42"), "X-Vobiz-Signature-V2-Nonce": "42" });
    expect(verifyVobizSignature(h, base, TOKEN).ok).toBe(true);
    expect(verifyVobizSignature(h, base, "other-token").ok).toBe(false);
  });
});

describe("voice config and XML helpers", () => {
  it("requires PUBLIC_URL and a token unless signatures are off", () => {
    expect(() => voiceConfigFromEnv({})).toThrow(/PUBLIC_URL/);
    expect(() => voiceConfigFromEnv({ PUBLIC_URL })).toThrow(/VOBIZ_AUTH_TOKEN/);
    expect(() => voiceConfigFromEnv({ PUBLIC_URL: "http://agent.example.com", VOBIZ_AUTH_TOKEN: TOKEN })).toThrow(/https/);
    expect(() => voiceConfigFromEnv({ PUBLIC_URL, VOBIZ_WEBHOOK_SIGNATURE: "off", NODE_ENV: "production" })).toThrow(/local/);
    expect(voiceConfigFromEnv({ PUBLIC_URL: `${PUBLIC_URL}/`, VOBIZ_AUTH_TOKEN: TOKEN }).publicUrl).toBe(PUBLIC_URL);
  });

  it("escapes caller-influenced text", () => {
    const body = gatherXml({ publicUrl: PUBLIC_URL, language: "en-US", say: `<Hangup/> & "quotes"` });
    expect(XMLValidator.validate(body)).toBe(true);
    expect(parser.parse(body).Response.Hangup).toBeUndefined();
  });

  it("makes text speakable", () => {
    expect(toSpeech("**Hi** see https://x.y/z\n\n- item")).toBe("Hi see a link - item");
    expect(toSpeech("A. ".repeat(300)).length).toBeLessThanOrEqual(400);
  });
});
