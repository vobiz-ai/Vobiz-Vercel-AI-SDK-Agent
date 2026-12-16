import { openai } from "@ai-sdk/openai";
import { gateway, type LanguageModel } from "ai";
import { modelConfigFromEnv } from "./config";
import { scriptedModel } from "./scripted-model";

/** Returns the language model chosen by AI_MODEL. */
export function getModel(env = process.env): LanguageModel {
  const cfg = modelConfigFromEnv(env);
  if (cfg.provider === "scripted") return scriptedModel();
  return cfg.provider === "gateway" ? gateway(cfg.modelId) : openai(cfg.modelId);
}
