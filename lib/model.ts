import { openai } from "@ai-sdk/openai";
import { gateway, type LanguageModel } from "ai";
import { modelConfigFromEnv } from "./config";

/** Returns the language model chosen by AI_MODEL. */
export function getModel(env = process.env): LanguageModel {
  const cfg = modelConfigFromEnv(env);
  return cfg.provider === "gateway" ? gateway(cfg.modelId) : openai(cfg.modelId);
}
