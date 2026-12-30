import { ChatAnthropic } from "@langchain/anthropic";
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import { ChatGoogleGenerativeAI } from "@langchain/google-genai";
import { ChatOpenAI } from "@langchain/openai";
import type { ModelRef } from "../shared/schema.js";
import type { Providers } from "./providers.js";

export type OpenModel = (ref: ModelRef) => Promise<BaseChatModel>;

export const openModel = (providers: Providers): OpenModel => async ({ provider, model }) => {
  const { baseUrl, key } = await providers.connection(provider);
  // Local servers often need no key, but the clients insist on one.
  const apiKey = key ?? "none";
  if (provider === "anthropic") return new ChatAnthropic({ model, apiKey, anthropicApiUrl: baseUrl.replace(/\/v1$/, ""), maxTokens: 4096, maxRetries: 1 });
  if (provider === "google") return new ChatGoogleGenerativeAI({ model, apiKey, baseUrl: baseUrl.replace(/\/v1beta$/, ""), maxRetries: 1 });
  return new ChatOpenAI({ model, apiKey, configuration: { baseURL: baseUrl }, maxRetries: 1, streamUsage: true });
};
