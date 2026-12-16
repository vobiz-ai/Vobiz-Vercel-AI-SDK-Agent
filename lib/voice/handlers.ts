import type { LanguageModel, ToolSet } from "ai";
import { ConfigError, type VoiceConfig } from "../config";
import { runPhoneTurn } from "./agent";
import type { CallMemory } from "./memory";
import { verifyVobizSignature, type NonceCache } from "./signature";
import { gatherXml, hangupXml, toSpeech } from "./xml";

export interface VoiceDeps {
  config: () => VoiceConfig;
  model: () => LanguageModel;
  tools: () => Promise<ToolSet>;
  memory: CallMemory;
  nonces: NonceCache;
  /** Longest time one agent turn may take before the caller hears an apology. */
  turnTimeoutMs?: number;
  log?: (msg: string) => void;
}

const GOODBYE = /\b(good ?bye|bye|that'?s all|hang up|end (the )?call|no,? thanks?)\b/i;
const MAX_SILENT_PROMPTS = 2;

const xml = (body: string) =>
  new Response(body, { headers: { "Content-Type": "text/xml; charset=utf-8", "Cache-Control": "no-store" } });

/** Vobiz sends form-encoded POSTs; query parameters (and GET) are accepted too. */
async function readParams(req: Request): Promise<Record<string, string>> {
  const url = new URL(req.url);
  const out: Record<string, string> = Object.fromEntries(url.searchParams);
  if (req.method === "POST") {
    const type = req.headers.get("content-type") ?? "";
    if (type.includes("application/x-www-form-urlencoded") || type.includes("multipart/form-data")) {
      const form = await req.formData();
      for (const [k, v] of form) if (typeof v === "string") out[k] = v;
    }
  }
  return out;
}

/** Rejects when `signal` aborts, so a slow MCP connection can't hold the call past the timeout. */
function untilAborted<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    signal.addEventListener("abort", () => reject(signal.reason), { once: true });
    promise.then(resolve, reject);
  });
}

export function createVoiceHandlers(deps: VoiceDeps) {
  const log = deps.log ?? ((m: string) => console.log(`[voice] ${m}`));
  // Vobiz expects callback answers within about 10 seconds, so stop the turn well before that.
  const turnTimeoutMs = deps.turnTimeoutMs ?? 8_000;

  /** Loads config and checks the Vobiz signature. Returns a Response to send instead, or the config. */
  function guard(req: Request, path: string): VoiceConfig | Response {
    let cfg: VoiceConfig;
    try {
      cfg = deps.config();
    } catch (err) {
      const msg = err instanceof ConfigError ? err.message : "voice config error";
      log(`config: ${msg}`);
      return Response.json({ error: msg }, { status: 500 });
    }
    if (cfg.signature !== "off") {
      const check = verifyVobizSignature(req.headers, `${cfg.publicUrl}${path}`, cfg.authToken, deps.nonces);
      const allowUnsigned = cfg.signature === "verify_if_present" && !check.present;
      if (!check.ok && !allowUnsigned) {
        log(`rejected ${path}: ${check.reason}`);
        return Response.json({ error: "invalid_signature" }, { status: 401 });
      }
    }
    return cfg;
  }

  /** Answer URL: greets the caller (or re-prompts after silence) and starts listening. */
  async function answer(req: Request): Promise<Response> {
    const cfg = guard(req, "/api/voice/answer");
    if (cfg instanceof Response) return cfg;
    const p = await readParams(req);
    const callId = p.CallUUID ?? "";
    if (p.noinput) {
      const silent = callId ? deps.memory.noInput(callId) : MAX_SILENT_PROMPTS + 1;
      if (silent > MAX_SILENT_PROMPTS) {
        if (callId) deps.memory.clear(callId);
        log(`call ${callId || "?"}: no input, hanging up`);
        return xml(hangupXml("I didn't hear anything, so I'll hang up now. Goodbye.", cfg.language));
      }
      return xml(gatherXml({ ...cfg, say: "Sorry, I didn't catch that. What can I help you with?" }));
    }
    log(`call ${callId || "?"}: answered (${p.Direction ?? "unknown direction"})`);
    return xml(gatherXml({ ...cfg, say: cfg.greeting }));
  }

  /** Gather action URL: one agent turn per caller utterance. */
  async function turn(req: Request): Promise<Response> {
    const cfg = guard(req, "/api/voice/turn");
    if (cfg instanceof Response) return cfg;
    const p = await readParams(req);
    const callId = p.CallUUID ?? "";
    const speech = (p.Speech ?? "").trim().slice(0, 1000);

    if (!callId) return Response.json({ error: "CallUUID is required" }, { status: 400 });
    if (!speech) return xml(gatherXml({ ...cfg, say: "Sorry, I didn't catch that. Could you say it again?" }));

    if (GOODBYE.test(speech)) {
      deps.memory.clear(callId);
      log(`call ${callId}: caller said goodbye`);
      return xml(hangupXml("Thanks for calling. Goodbye.", cfg.language));
    }
    if (deps.memory.turns(callId) >= cfg.maxTurns) {
      deps.memory.clear(callId);
      log(`call ${callId}: reached ${cfg.maxTurns} turns`);
      return xml(hangupXml("We've reached the end of this call. Thanks for calling. Goodbye.", cfg.language));
    }

    const started = Date.now();
    const signal = AbortSignal.timeout(turnTimeoutMs);
    try {
      const { text, messages } = await runPhoneTurn({
        model: deps.model(),
        tools: await untilAborted(deps.tools(), signal),
        history: deps.memory.messages(callId),
        speech,
        from: p.From,
        abortSignal: signal,
      });
      deps.memory.addTurn(callId, messages);
      const say = toSpeech(text) || "Sorry, I don't have an answer for that.";
      log(`call ${callId}: turn ${deps.memory.turns(callId)} in ${Date.now() - started} ms`);
      return xml(gatherXml({ ...cfg, say }));
    } catch (err) {
      log(`call ${callId}: turn failed: ${err instanceof Error ? err.message : String(err)}`);
      return xml(gatherXml({ ...cfg, say: "Sorry, I had trouble with that. Please try again." }));
    }
  }

  /** Hangup URL: forgets the call. */
  async function hangup(req: Request): Promise<Response> {
    const cfg = guard(req, "/api/voice/hangup");
    if (cfg instanceof Response) return cfg;
    const p = await readParams(req);
    if (p.CallUUID) deps.memory.clear(p.CallUUID);
    log(`call ${p.CallUUID ?? "?"}: hung up (${p.HangupCause ?? "no cause"})`);
    return Response.json({ ok: true });
  }

  return { answer, turn, hangup };
}
