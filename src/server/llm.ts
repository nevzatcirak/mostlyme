import type { ModelRef } from "../shared/schema.js";
import { Problem } from "./problem.js";
import type { Providers } from "./providers.js";
import type { Store } from "./store.js";

/** One text answer from the configured models, counted against the daily token limit. */
export class Llm {
  constructor(private store: Store, private providers: Providers, private http: typeof fetch) {}

  /** `small` asks the small model first, for short jobs. Without one, the main model answers. */
  async complete(system: string, prompt: string, { small = false } = {}): Promise<string> {
    const { main, fast, fallback } = await this.store.get("models");
    const first = (small && fast) || main;
    if (!first) throw new Problem(409, "model_missing");
    await this.checkBudget();
    try {
      return await this.ask(first, system, prompt);
    } catch (e) {
      if (!fallback) throw e;
      console.error(`Main model failed, using the backup: ${(e as Error).message}`);
      await this.checkBudget();
      return this.ask(fallback, system, prompt);
    }
  }

  async checkBudget() {
    const [row] = await this.store.db.query("SELECT tokens::text FROM token_usage WHERE day = current_date");
    if (Number(row?.tokens ?? 0) >= (await this.store.get("limits")).dailyTokens) throw new Problem(429, "token_limit");
  }

  async record(tokens: number) {
    await this.store.db.query(
      "INSERT INTO token_usage (day, tokens) VALUES (current_date, $1) ON CONFLICT (day) DO UPDATE SET tokens = token_usage.tokens + excluded.tokens", [tokens]);
  }

  private async ask({ provider, model }: ModelRef, system: string, prompt: string) {
    const { baseUrl, headers } = await this.providers.connection(provider);
    const [url, body] =
      provider === "anthropic" ? [`${baseUrl}/messages`, { model, max_tokens: 16_000, system, messages: [{ role: "user", content: prompt }] }]
      : provider === "google" ? [`${baseUrl}/models/${encodeURIComponent(model)}:generateContent`, {
          systemInstruction: { parts: [{ text: system }] }, contents: [{ role: "user", parts: [{ text: prompt }] }] }]
      : [`${baseUrl}/chat/completions`, { model, messages: [{ role: "system", content: system }, { role: "user", content: prompt }] }];
    let res: Response, data: any;
    try {
      res = await this.http(url, {
        method: "POST", redirect: "error", signal: AbortSignal.timeout(300_000),
        headers: { ...headers, "content-type": "application/json" }, body: JSON.stringify(body),
      });
      data = await res.json().catch(() => null);
    } catch {
      throw new Problem(502, "provider_unreachable");
    }
    this.providers.check(provider, res);
    const [text, tokens] =
      provider === "anthropic" ? [data?.content?.filter((p: any) => p.type === "text").map((p: any) => p.text).join(""), data?.usage?.input_tokens + data?.usage?.output_tokens]
      : provider === "google" ? [data?.candidates?.[0]?.content?.parts?.filter((p: any) => !p.thought).map((p: any) => p.text ?? "").join(""), data?.usageMetadata?.totalTokenCount]
      : [data?.choices?.[0]?.message?.content, data?.usage?.total_tokens];
    // Servers that report no usage are counted by size, at about four characters a token.
    const used = Number.isFinite(tokens) ? tokens : Math.ceil((system.length + prompt.length + String(text ?? "").length) / 4);
    await this.record(used);
    if (typeof text !== "string" || !text) throw new Problem(502, "provider_failed", `${provider} sent no text`);
    return text;
  }
}
