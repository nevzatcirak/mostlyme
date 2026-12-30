import { Hono, type Context, type MiddlewareHandler } from "hono";
import { bodyLimit } from "hono/body-limit";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { secureHeaders } from "hono/secure-headers";
import { z } from "zod";
import {
  Assistant, Limits, LOGIN_PROVIDERS, Models, Onboarding, PROVIDER_IDS, Rules, VISIBILITIES,
  type LoginProvider, type SettingKey, type Settings, type Status,
} from "../shared/schema.js";
import { Auth, type Identity, type SessionKind } from "./auth.js";
import { randomToken, Vault } from "./crypto.js";
import type { Db } from "./db.js";
import type { Env } from "./env.js";
import { GitHub } from "./github.js";
import { Google } from "./google.js";
import { Problem } from "./problem.js";
import { Providers } from "./providers.js";
import { Store } from "./store.js";

type Vars = { Variables: { session: SessionKind | null } };
type Ctx = Context<Vars>;

export function createApp(env: Pick<Env, "publicUrl" | "secret">, db: Db, http: typeof fetch = fetch) {
  const store = new Store(db, new Vault(env.secret));
  const auth = new Auth(db);
  const github = new GitHub(store, env.publicUrl, http);
  const google = new Google(store, env.publicUrl, http);
  const providers = new Providers(store, http);
  const secure = env.publicUrl.startsWith("https:");
  const names = secure ? { session: "__Host-owm", state: "__Host-owm_state" } : { session: "owm", state: "owm_state" };
  const cookie = { httpOnly: true, secure, sameSite: "Lax", path: "/" } as const;
  const unlockAttempts = new Window(10, 10 * 60_000);

  const app = new Hono<Vars>();
  app.use(secureHeaders({
    contentSecurityPolicy: {
      defaultSrc: ["'self'"], imgSrc: ["'self'", "data:"], frameAncestors: ["'none'"], baseUri: ["'none'"],
      objectSrc: ["'none'"], formAction: ["'self'", "https://github.com"],
    },
    xFrameOptions: "DENY", referrerPolicy: "no-referrer",
    strictTransportSecurity: secure ? "max-age=31536000" : false,
  }));
  app.use("/api/*", bodyLimit({ maxSize: 64 * 1024 }));
  app.use("/api/*", async (c, next) => {
    c.header("cache-control", "no-store");
    // Changes are only accepted from this instance's own pages.
    if (c.req.method !== "GET" && c.req.method !== "HEAD" && c.req.header("origin") !== env.publicUrl) throw new Problem(403, "bad_origin");
    c.set("session", await auth.session(getCookie(c, names.session)));
    await next();
  });
  app.onError((e, c) => {
    if (e instanceof Problem) {
      if (e.status >= 500) console.error(e.message);
      return c.json({ error: e.code }, e.status);
    }
    if (e instanceof z.ZodError) return c.json({ error: "invalid_input" }, 400);
    console.error(e);
    return c.json({ error: "internal" }, 500);
  });

  const need = (...kinds: SessionKind[]): MiddlewareHandler<Vars> => async (c, next) => {
    const session = c.get("session");
    if (!session) throw new Problem(401, "sign_in_required");
    if (!kinds.includes(session)) throw new Problem(403, "not_allowed");
    await next();
  };
  const owner = need("owner");
  const actor = async (c: Ctx) => (c.get("session") === "owner" ? (await auth.owner())!.label : "setup");
  const read = async <T extends z.ZodType>(c: Ctx, schema: T): Promise<z.infer<T>> =>
    schema.parse(await c.req.json().catch(() => null));
  const signIn = async (c: Ctx, kind: SessionKind) => {
    const old = getCookie(c, names.session);
    if (old) await auth.endSession(old);
    const { token, maxAge } = await auth.createSession(kind);
    setCookie(c, names.session, token, { ...cookie, maxAge });
  };
  const back = (c: Ctx, error?: string) => c.redirect(error ? `/?error=${error}` : "/");

  // ---- Open to everyone ----
  app.get("/api/health", async (c) => { await db.query("SELECT 1"); return c.json({ ok: true }); });

  app.get("/api/status", async (c) => {
    const [assistant, who, onboarding, ghApp, logins] = await Promise.all([
      store.get("assistant"), auth.owner(), store.get("onboarding"), github.app(), configured(),
    ]);
    const session = c.get("session");
    return c.json<Status>({
      assistant, claimed: !!who, session: session ?? "none",
      owner: session === "owner" && who ? { label: who.label, provider: who.provider } : null,
      logins: who ? logins.filter((p) => p === who.provider) : logins,
      githubApp: session && ghApp ? { slug: ghApp.slug } : null,
      onboardingDone: onboarding.done,
    });
  });

  // ---- Setup, until somebody owns the instance ----
  app.post("/api/setup/unlock", async (c) => {
    const { code } = await read(c, z.strictObject({ code: z.string().trim().min(1).max(100) }));
    if (!unlockAttempts.take()) throw new Problem(429, "too_many_attempts");
    if (!(await auth.checkSetupCode(code))) throw new Problem(403, "setup_code_wrong");
    await signIn(c, "setup");
    return c.json({ ok: true });
  });

  // Also open to the owner: someone who signed in with Google can connect GitHub later.
  app.post("/api/setup/github/manifest", need("setup", "owner"), async (c) => {
    const { organizations } = await read(c, z.strictObject({ organizations: z.boolean() }));
    const state = await auth.createState("manifest");
    setCookie(c, names.state, state, { ...cookie, maxAge: 3600 });
    const { name } = await store.get("assistant");
    return c.json({
      action: `https://github.com/settings/apps/new?state=${state}`,
      manifest: JSON.stringify(github.manifest(name, organizations)),
    });
  });

  const takeState = async (c: Ctx, kind: "manifest" | LoginProvider) => {
    const state = c.req.query("state");
    const mine = getCookie(c, names.state);
    deleteCookie(c, names.state, { ...cookie });
    return state && state === mine ? auth.takeState(kind, state) : null;
  };

  app.get("/api/setup/github/callback", async (c) => {
    const code = c.req.query("code");
    const state = await takeState(c, "manifest");
    if (!c.get("session") || !state || !code) return back(c, "github_failed");
    try { await github.convertManifest(code, await actor(c)); } catch (e) { return back(c, failure(e)); }
    return c.get("session") === "owner" ? c.redirect("/?installed=1") : back(c);
  });

  app.put("/api/setup/google", need("setup", "owner"), async (c) => {
    const input = await read(c, z.strictObject({
      clientId: z.string().trim().regex(/^[\w-]+\.apps\.googleusercontent\.com$/), clientSecret: z.string().trim().min(10).max(200),
    }));
    await google.save(input.clientId, input.clientSecret, await actor(c));
    return c.json({ ok: true });
  });

  // ---- Sign-in ----
  const signIns: Record<LoginProvider, GitHub | Google> = { github, google };
  const configured = async () => {
    const [a, b] = await Promise.all([github.app(), google.clientId()]);
    return LOGIN_PROVIDERS.filter((p) => (p === "github" ? a : b));
  };

  for (const provider of LOGIN_PROVIDERS) {
    app.get(`/api/auth/${provider}/start`, async (c) => {
      if (!(await auth.owner()) && c.get("session") !== "setup") return back(c, "setup_required");
      const verifier = randomToken();
      const state = await auth.createState(provider, verifier);
      setCookie(c, names.state, state, { ...cookie, maxAge: 3600 });
      try { return c.redirect(await signIns[provider].authorizeUrl(state, verifier)); } catch (e) { return back(c, failure(e)); }
    });

    app.get(`/api/auth/${provider}/callback`, async (c) => {
      const code = c.req.query("code");
      const state = await takeState(c, provider);
      if (!state?.verifier || !code) return back(c, "login_failed");
      let user: Identity;
      try { user = await signIns[provider].identify(code, state.verifier); } catch (e) { return back(c, failure(e)); }

      const seen = { provider, subject: user.subject };
      if (c.get("session") === "setup" && (await auth.claim(user))) await store.audit(user.label, "instance.claimed", seen);
      const who = await auth.owner();
      if (who?.provider !== provider || who.subject !== user.subject) {
        await store.audit(user.label, "login.refused", seen);
        return back(c, "not_owner");
      }
      if (who.label !== user.label) await auth.rememberLabel(user.label);
      await signIn(c, "owner");
      await store.audit(user.label, "login", seen);
      return back(c);
    });
  }

  app.post("/api/auth/logout", async (c) => {
    const token = getCookie(c, names.session);
    if (token) await auth.endSession(token);
    deleteCookie(c, names.session, { ...cookie });
    return c.json({ ok: true });
  });

  // ---- Settings ----
  const setting = <K extends SettingKey>(key: K, schema: z.ZodType<Settings[K]>, guard = owner) => {
    app.get(`/api/settings/${key}`, guard, async (c) => c.json(await store.get(key)));
    app.put(`/api/settings/${key}`, guard, async (c) => {
      const value = await read(c, schema);
      await store.set(key, value, await actor(c));
      return c.json(value);
    });
  };
  setting("assistant", Assistant, need("setup", "owner"));
  setting("rules", Rules);
  setting("models", Models);
  setting("limits", Limits);
  setting("onboarding", Onboarding);

  const providerId = (c: Ctx) => z.enum(PROVIDER_IDS).parse(c.req.param("id"));
  app.get("/api/providers", owner, async (c) => c.json(await providers.list()));
  app.put("/api/providers/:id", owner, async (c) => {
    const input = await read(c, z.strictObject({
      baseUrl: z.string().trim().max(500).optional(), apiKey: z.string().trim().min(1).max(1000).nullable().optional(),
    }));
    await providers.save(providerId(c), input, await actor(c));
    return c.json(await providers.list());
  });
  app.get("/api/providers/:id/models", owner, async (c) => c.json(await providers.models(providerId(c))));

  // ---- Repositories ----
  const rowId = (c: Ctx) => z.string().regex(/^\d{1,18}$/).parse(c.req.param("id"));
  app.get("/api/repos", owner, async (c) => c.json(await github.list()));
  app.post("/api/repos/sync", owner, async (c) => {
    await github.sync();
    return c.json(await github.list());
  });
  app.put("/api/repos/:id", owner, async (c) => {
    const { visibility } = await read(c, z.strictObject({ visibility: z.enum(VISIBILITIES) }));
    const repo = await github.setVisibility(rowId(c), visibility);
    await store.audit(await actor(c), "repo.visibility", { repo, visibility });
    return c.json({ ok: true });
  });
  app.put("/api/installations/:id", owner, async (c) => {
    const { trusted } = await read(c, z.strictObject({ trusted: z.boolean() }));
    const account = await github.setTrusted(rowId(c), trusted);
    await store.audit(await actor(c), "installation.trust", { account, trusted });
    if (trusted) await github.sync();
    return c.json(await github.list());
  });

  app.get("/api/audit", owner, async (c) =>
    c.json(await store.auditLog(z.string().regex(/^\d{1,18}$/).optional().parse(c.req.query("before")))));

  app.all("/api/*", () => { throw new Problem(404, "not_found"); });
  return { app, auth, store };
}

const failure = (e: unknown) => {
  if (e instanceof Problem) return e.code;
  console.error(e);
  return "internal";
};

/** At most `max` calls per window, across all callers. */
class Window {
  private hits: number[] = [];
  constructor(private max: number, private ms: number) {}
  take(now = Date.now()) {
    this.hits = this.hits.filter((t) => t > now - this.ms);
    if (this.hits.length >= this.max) return false;
    this.hits.push(now);
    return true;
  }
}
