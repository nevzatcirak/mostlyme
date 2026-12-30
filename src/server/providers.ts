import { hasEditableUrl, PROVIDER_IDS, PROVIDERS, type ProviderId, type ProviderState } from "../shared/schema.js";
import { Problem } from "./problem.js";
import type { Actor, Store } from "./store.js";

/** Connections to model providers. Keys go in, and never come back out through the API. */
export class Providers {
  constructor(private store: Store, private http: typeof fetch) {}

  async list(): Promise<ProviderState[]> {
    const urls = new Map((await this.store.db.query("SELECT id, base_url FROM providers")).map((r) => [r.id, r.base_url]));
    const keys = new Set((await this.store.db.query("SELECT name FROM secrets")).map((r) => r.name));
    return PROVIDER_IDS.map((id) => ({
      id, baseUrl: urls.get(id) ?? PROVIDERS[id].baseUrl, hasKey: keys.has(`provider.${id}`),
    }));
  }

  async save(id: ProviderId, input: { baseUrl?: string; apiKey?: string | null }, actor: Actor) {
    const wanted = input.baseUrl === undefined ? undefined : normalizeUrl(id, input.baseUrl);
    await this.store.db.tx(async (q) => {
      // One save at a time per provider, so a key is always stored next to the address it came with.
      await q.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`provider.${id}`]);
      const [row] = await q.query("SELECT base_url FROM providers WHERE id = $1", [id]);
      const current = row?.base_url ?? PROVIDERS[id].baseUrl;
      const baseUrl = wanted ?? current;
      if (baseUrl !== current) {
        await q.query("INSERT INTO providers (id, base_url) VALUES ($1, $2) ON CONFLICT (id) DO UPDATE SET base_url = excluded.base_url", [id, baseUrl]);
        // A saved key belongs to the address it was entered for. Never send it to a new one.
        await this.store.setSecret(`provider.${id}`, null, q);
      }
      if (input.apiKey !== undefined) await this.store.setSecret(`provider.${id}`, input.apiKey, q);
      await this.store.audit(actor.label, "provider.updated", {
        provider: id, addressChanged: baseUrl !== current,
        key: input.apiKey === undefined ? "unchanged" : input.apiKey === null ? "removed" : "replaced",
      }, q);
    });
  }

  /** Lists the models the saved connection can use. Costs no tokens. */
  async models(id: ProviderId): Promise<string[]> {
    const { baseUrl, headers } = await this.connection(id);
    const query = id === "anthropic" ? "?limit=1000" : id === "google" ? "?pageSize=1000" : "";
    let res: Response;
    try {
      res = await this.http(`${baseUrl}/models${query}`, { headers, redirect: "error", signal: AbortSignal.timeout(15_000) });
    } catch {
      throw new Problem(502, "provider_unreachable");
    }
    // Gemini answers 400 to a bad key.
    if (id === "google" && res.status === 400) throw new Problem(400, "provider_key_rejected");
    this.check(id, res);
    const body: any = await res.json().catch(() => null);
    const names = id === "google"
      ? body?.models?.filter((m: any) => m.supportedGenerationMethods?.includes("generateContent")).map((m: any) => String(m.name).replace(/^models\//, ""))
      : body?.data?.map((m: any) => String(m.id));
    if (!Array.isArray(names)) throw new Problem(502, "provider_failed", `${id} sent an unexpected model list`);
    return names.sort();
  }

  check(id: ProviderId, res: Response) {
    if (res.status === 401 || res.status === 403) throw new Problem(400, "provider_key_rejected");
    if (!res.ok) throw new Problem(502, "provider_failed", `${id} answered ${res.status}`);
  }

  async connection(id: ProviderId) {
    // One statement, so the address and the key belong to the same saved connection.
    const [row] = await this.store.db.query(
      "SELECT (SELECT base_url FROM providers WHERE id = $1) AS base_url, (SELECT sealed FROM secrets WHERE name = $2) AS sealed",
      [id, `provider.${id}`]);
    const baseUrl = row!.base_url ?? PROVIDERS[id].baseUrl;
    const key = row!.sealed ? this.store.open(`provider.${id}`, row!.sealed) : null;
    if (!baseUrl) throw new Problem(400, "provider_url_missing");
    if (PROVIDERS[id].needsKey && !key) throw new Problem(400, "provider_key_missing");
    const headers: Record<string, string> =
      id === "anthropic" ? { "x-api-key": key!, "anthropic-version": "2023-06-01" }
      : id === "google" ? { "x-goog-api-key": key! }
      : key ? { authorization: `Bearer ${key}` } : {};
    return { baseUrl: baseUrl as string, headers, key };
  }
}

function normalizeUrl(id: ProviderId, value: string) {
  if (!hasEditableUrl(id)) throw new Problem(400, "provider_url_fixed");
  let url: URL;
  try { url = new URL(value); } catch { throw new Problem(400, "provider_url_invalid"); }
  const host = url.hostname.replace(/^\[|\]$/g, "");
  // Local addresses are fine (Ollama); cloud metadata services are not.
  const metadata = host.startsWith("169.254.") || host.toLowerCase().startsWith("fe80:") || host === "metadata.google.internal";
  if (!/^https?:$/.test(url.protocol) || url.username || url.password || url.search || url.hash || metadata) throw new Problem(400, "provider_url_invalid");
  return url.href.replace(/\/+$/, "");
}
