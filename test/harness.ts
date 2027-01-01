import { BaseChatModel } from "@langchain/core/language_models/chat_models";
import { AIMessage, AIMessageChunk, type BaseMessage } from "@langchain/core/messages";
import type { CallbackManagerForLLMRun } from "@langchain/core/callbacks/manager";
import { ChatGenerationChunk } from "@langchain/core/outputs";
import { generateKeyPairSync } from "node:crypto";
import { beforeEach } from "vitest";
import { createApp } from "../src/server/app.js";
import { openDb, type Db } from "../src/server/db.js";

export const URL_ = "https://me.example";
const pem = generateKeyPairSync("rsa", { modulusLength: 2048 }).privateKey.export({ type: "pkcs8", format: "pem" });
export const GOOGLE_CLIENT = "123-abc.apps.googleusercontent.com";

type World = {
  db: Db; api: ReturnType<typeof createApp>; calls: { url: string; init: RequestInit }[];
  gh: { user: { id: number; login: string }; installations: any[]; repos: any[]; slug?: string };
  claims: Record<string, unknown>;
  during: (url: string) => unknown;
  /** What the model answers, given the prompt. */
  answer: (prompt: string) => unknown;
  /** What the chat models say, by model name. A thrown error is a failing model. */
  say: (model: string, messages: BaseMessage[], options: any) => string | AIMessage;
  /** What Medium answers for a feed. */
  feed: (url: string) => Response;
  /** What Instagram answers, by path after the version. */
  insta: (path: string, query: URLSearchParams) => Response;
  /** Repository details by full name. */
  details: Record<string, { info?: object; languages?: object; readme?: string }>;
};
export const w = {} as World;

export const http: typeof fetch = async (input, init = {}) => {
  const url = String(input);
  w.calls.push({ url, init });
  await w.during(url);
  const json = (v: unknown, status = 200) => Response.json(v, { status });
  if (url.includes("/conversions")) return json({ client_id: "Iv1", client_secret: "gh-secret", pem, slug: "cirak-x", owner: { id: 7 } });
  if (url.endsWith("/login/oauth/access_token")) return json({ access_token: "ghu_x" });
  if (url === "https://api.github.com/user") return json(w.gh.user);
  if (url.includes("/access_tokens")) return json({ token: "ghs_x" });
  if (url === "https://api.github.com/app" && w.gh.slug) return json({ slug: w.gh.slug });
  if (url.includes("/app/installations?")) return json(w.gh.installations);
  if (url.includes("/installation/repositories?")) return json({ repositories: w.gh.repos });
  if (url === "https://oauth2.googleapis.com/token") return json({ id_token: `h.${Buffer.from(JSON.stringify(w.claims)).toString("base64url")}.s` });
  if (url.endsWith("/models?limit=1000")) return json({ data: [{ id: "m2" }, { id: "m1" }] });
  if (url.endsWith("/v1/messages")) {
    const answer = w.answer(JSON.parse(init.body as string).messages[0].content);
    return json({ content: [{ type: "text", text: typeof answer === "string" ? answer : JSON.stringify(answer) }], usage: { input_tokens: 700, output_tokens: 300 } });
  }
  if (url.startsWith("https://medium.com/feed/")) return w.feed(url);
  if (/^https:\/\/graph\.(instagram|facebook)\.com\//.test(url)) { const u = new URL(url); return w.insta(u.pathname.replace("/v26.0", ""), u.searchParams); }
  const repo = /^https:\/\/api\.github\.com\/repos\/([^/]+\/[^/]+)(\/\w+)?$/.exec(url);
  if (repo) {
    const found = w.details[repo[1]!] ?? {};
    if (repo[2] === "/languages") return json(found.languages ?? {});
    if (repo[2] === "/readme") return found.readme === undefined ? json({}, 404) : new Response(found.readme);
    return json({ name: repo[1]!.split("/")[1], html_url: `https://github.com/${repo[1]}`, ...found.info });
  }
  return json({}, 401);
};

export class Browser {
  jar = new Map<string, string>();
  /** Whether the GitHub App lets visitors sign in too. */
  open = false;
  async go(path: string, init: { method?: string; body?: unknown; origin?: string | null } = {}) {
    const headers: Record<string, string> = { cookie: [...this.jar].map(([k, v]) => `${k}=${v}`).join("; ") };
    if (init.origin !== null) headers.origin = init.origin ?? URL_;
    if (init.body !== undefined) headers["content-type"] = "application/json";
    const res = await w.api.app.request(URL_ + path, { method: init.method ?? "GET", headers, body: init.body === undefined ? undefined : JSON.stringify(init.body) });
    for (const c of res.headers.getSetCookie()) {
      const [pair] = c.split(";"); const i = pair!.indexOf("=");
      if (/max-age=0/i.test(c)) this.jar.delete(pair!.slice(0, i)); else this.jar.set(pair!.slice(0, i), pair!.slice(i + 1));
    }
    return res;
  }
  put = (path: string, body: unknown) => this.go(path, { method: "PUT", body });
  post = (path: string, body: unknown = {}) => this.go(path, { method: "POST", body });
  del = (path: string) => this.go(path, { method: "DELETE" });
  async json(path: string) { return (await this.go(path)).json() as Promise<any>; }
  async unlock() { return this.post("/api/setup/unlock", { code: (await w.api.auth.issueSetupCode())! }); }
  async createApp() {
    const { action } = await (await this.post("/api/setup/github/manifest", { open: this.open })).json() as any;
    return this.go(`/api/setup/github/callback?code=c&state=${new URL(action).searchParams.get("state")}`);
  }
  async login(provider: "github" | "google", visitor = false) {
    const to = new URL((await this.go(`/api/auth/${provider}/start${visitor ? "?visitor" : ""}`)).headers.get("location")!, URL_);
    if (provider === "google") w.claims = { iss: "https://accounts.google.com", aud: GOOGLE_CLIENT, sub: "g-1", email: "a@b.co", exp: Date.now() / 1000 + 60, nonce: to.searchParams.get("nonce"), ...w.claims };
    return this.go(`/api/auth/${provider}/callback?code=c&state=${to.searchParams.get("state")}`);
  }
  async own() { await this.unlock(); await this.createApp(); await this.login("github"); return this; }
}

export function useWorld() {
  beforeEach(async () => {
    Object.assign(w, {
      calls: [], claims: {}, during: () => {}, answer: () => [], say: () => "Hello.", details: {}, feed: () => new Response("", { status: 404 }), insta: () => Response.json({ error: { code: 190 } }, { status: 400 }),
      gh: { user: { id: 7, login: "ada" }, installations: [], repos: [] },
    });
    w.db = await openDb("");
    w.api = createApp({ publicUrl: URL_, secret: "x".repeat(32) }, w.db, http, undefined, async ({ model }) => new ScriptedModel(model));
    return () => w.db.close();
  });
}

/** Streams what the test scripted, a few letters at a time. */
export class ScriptedModel extends BaseChatModel {
  constructor(private model: string, private bound: object = {}) { super({}); }
  _llmType() { return "scripted"; }
  override bindTools(tools: any[], options?: object) { return new ScriptedModel(this.model, { tools, ...options }) as any; }
  async *_streamResponseChunks(messages: BaseMessage[], options: any, run?: CallbackManagerForLLMRun): AsyncGenerator<ChatGenerationChunk> {
    const said = w.say(this.model, messages, { ...this.bound, ...options });
    const message = typeof said === "string" ? new AIMessage(said) : said;
    for (const text of message.text.match(/[\s\S]{1,3}/g) ?? []) {
      options.signal?.throwIfAborted();
      const chunk = new ChatGenerationChunk({ text, message: new AIMessageChunk(text) });
      yield chunk;
      await run?.handleLLMNewToken(text, undefined, undefined, undefined, undefined, { chunk });
    }
    yield new ChatGenerationChunk({ text: "", message: new AIMessageChunk({
      content: "", usage_metadata: { input_tokens: 80, output_tokens: 20, total_tokens: 100 },
      tool_call_chunks: (message.tool_calls ?? []).map((t, index) => ({ name: t.name, args: JSON.stringify(t.args), id: t.id, index, type: "tool_call_chunk" as const })),
    }) });
  }
  async _generate(messages: BaseMessage[], options: any) {
    let whole: ChatGenerationChunk | undefined;
    for await (const c of this._streamResponseChunks(messages, options)) whole = whole ? whole.concat(c) : c;
    return { generations: [whole!] };
  }
}
