import { CORE_ENTITY_TYPES } from "../shared/ontology.js";
import { Hono, type Context, type MiddlewareHandler } from "hono";
import { stream } from "hono/streaming";
import { bodyLimit } from "hono/body-limit";
import { cors } from "hono/cors";
import { deleteCookie, getCookie, setCookie } from "hono/cookie";
import { secureHeaders } from "hono/secure-headers";
import { extractText } from "unpdf";
import { z } from "zod";
import { CONVERSATION_FILTERS, ConversationAction,
  Assistant, Limits, LOGIN_PROVIDERS, Models, Onboarding, MAX_DOCUMENT_BYTES, MAX_MESSAGE, PROVIDER_IDS, RequestAnswer, RequestInput, RefreshPlan, Retention, Rules, Sharing, VISIBILITIES,
  type LoginProvider, type SettingKey, type Settings, type Status,
} from "../shared/schema.js";
import { mediumAccount } from "../shared/links.js";
import { Agent } from "./agent.js";
import { Auth, type Identity, type SessionKind } from "./auth.js";
import { Chat } from "./chat.js";
import { Conversations, CURSOR } from "./conversations.js";
import { randomToken, sha256, Vault } from "./crypto.js";
import type { Db } from "./db.js";
import type { Env } from "./env.js";
import { GitHub } from "./github.js";
import { Google } from "./google.js";
import { Instagram } from "./instagram.js";
import { Knowledge } from "./knowledge.js";
import { Links, visibleLinks } from "./links.js";
import { Llm } from "./llm.js";
import { mcpHandler } from "./mcp.js";
import { Notifier, type NotifierDeps } from "./notify.js";
import { notifyRoutes } from "./notify-routes.js";
import { openModel, type OpenModel } from "./models.js";
import { Problem } from "./problem.js";
import { Providers } from "./providers.js";
import { AccessKeys } from "./keys.js";
import { Reader } from "./reader.js";
import { Refresh } from "./refresh.js";
import { MCP_PATHS, OAuth, OAuthError } from "./oauth.js";
import type { Get } from "./pages.js";
import { Requests } from "./requests.js";
import { TelegramReplies } from "./telegram.js";
import { Store, type Actor } from "./store.js";
import { VERSION } from "./version.js";
import { TodayPage } from "./today.js";
import { VISITOR_DAYS, Visitors, type Visitor } from "./visitors.js";

type Vars = { Variables: { session: SessionKind | null; visitor: Visitor | null } };
type Ctx = Context<Vars>;

/** The posts an answer may link to: the newest, and the most viewed that the assistant can be asked for. */
async function postLinks(reader: Reader) {
  const posts = [...await reader.posts({ limit: 50 }), ...await reader.posts({ sort: "views", limit: 15 })];
  return [...new Map(posts.map((p) => [p.address, { site: p.site, url: p.address }])).values()];
}

export function createApp(env: Pick<Env, "publicUrl" | "adminUrl" | "secret">, db: Db, http: typeof fetch = fetch, clientIp: (c: Context) => string = () => "local", models?: OpenModel, notifications?: Partial<NotifierDeps>, pages?: Get) {
  const vault = new Vault(env.secret);
  const store = new Store(db, vault);
  const auth = new Auth(db);
  const github = new GitHub(store, env.publicUrl, http, env.adminUrl);
  const google = new Google(store, http);
  const providers = new Providers(store, http);
  const llm = new Llm(store, providers, http);
  const knowledge = new Knowledge(store, github, llm, http);
  const instagram = new Instagram(store, http);
  const refresh = new Refresh(store, knowledge, instagram);
  const links = new Links(store);
  const visitors = new Visitors(db);
  const conversations = new Conversations(store, llm);
  const today = new TodayPage(store);
  const notifier = new Notifier(store, `${env.adminUrl ?? env.publicUrl}/admin`, http, notifications);
  const requests = new Requests(store, visitors, notifier);
  const telegram = new TelegramReplies(store, notifier, requests, llm, http);
  const keys = new AccessKeys(store);
  const oauth = new OAuth(store, vault, env.publicUrl, env.adminUrl ?? env.publicUrl);
  const chat = new Chat(store, visitors, new Agent(store, llm, models ?? openModel(providers)), requests, (event) => notifier.notify(event), pages, VERSION);
  // The dashboard's own port marks its requests, see main.ts. A header could be forged, a port cannot.
  const atDashboard = (c: Context) => !env.adminUrl || (c.env as { dashboard?: boolean } | undefined)?.dashboard === true;
  const base = (c: Context) => (env.adminUrl && atDashboard(c) ? env.adminUrl : env.publicUrl);
  const isSecure = (c: Context) => base(c).startsWith("https:");
  const names = {
    session: (c: Context) => (isSecure(c) ? "__Host-mostlyme" : "mostlyme"),
    state: (c: Context) => (isSecure(c) ? "__Host-mostlyme_state" : "mostlyme_state"),
    visitor: (c: Context) => (isSecure(c) ? "__Host-mostlyme_visitor" : "mostlyme_visitor"),
  };
  const cookie = (c: Context) => ({ httpOnly: true, secure: isSecure(c), sameSite: "Lax", path: "/" }) as const;

  const app = new Hono<Vars>();
  const headers = (secure: boolean) => secureHeaders({
    contentSecurityPolicy: {
      defaultSrc: ["'self'"], imgSrc: ["'self'", "data:"], frameAncestors: ["'none'"], baseUri: ["'none'"],
      objectSrc: ["'none'"], formAction: ["'self'", "https://github.com"],
    },
    xFrameOptions: "DENY", referrerPolicy: "no-referrer",
    strictTransportSecurity: secure ? "max-age=31536000" : false,
  });
  const safe = headers(true), local = headers(false);
  app.use((c, next) => (isSecure(c) ? safe : local)(c, next));
  // With a separate dashboard, the public address knows only what a visitor needs. Everything else does not exist there.
  app.use(async (c, next) => {
    if (!atDashboard(c) && (/^\/admin(\/|$)/.test(c.req.path) || (c.req.path.startsWith("/api/") && !VISITOR_API.test(c.req.path)))) throw new Problem(404, "not_found");
    await next();
  });
  app.get("/", async (c, next) => {
    if (env.adminUrl && atDashboard(c)) return c.redirect("/admin");
    // GitHub Apps created before the dashboard moved still send their owner here.
    if (!env.adminUrl && c.req.query("installed") !== undefined) return c.redirect("/admin?installed=1");
    await next();
  });
  const small = bodyLimit({ maxSize: 64 * 1024 });
  const document = bodyLimit({ maxSize: MAX_DOCUMENT_BYTES + 64 * 1024, onError: () => { throw new Problem(413, "document_too_large"); } });
  app.use("/api/*", (c, next) => (c.req.path === "/api/knowledge/documents" ? document : small)(c, next));
  app.use("/api/*", async (c, next) => {
    c.header("cache-control", "no-store");
    // Changes are only accepted from this instance's own pages.
    if (c.req.method !== "GET" && c.req.method !== "HEAD" && c.req.header("origin") !== base(c)) throw new Problem(403, "bad_origin");
    c.set("session", atDashboard(c) ? await auth.session(getCookie(c, names.session(c))) : null);
    c.set("visitor", await visitors.find(getCookie(c, names.visitor(c))));
    await next();
  });
  app.onError((e, c) => {
    if (e instanceof OAuthError) return c.json({ error: e.code }, e.status);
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
  const actor = async (c: Ctx): Promise<Actor> =>
    c.get("session") === "owner" ? { label: (await auth.owner())!.label, setup: false } : { label: "setup", setup: true };
  const read = async <T extends z.ZodType>(c: Ctx, schema: T): Promise<z.infer<T>> =>
    schema.parse(await c.req.json().catch(() => null));
  const signIn = async (c: Ctx, kind: SessionKind) => {
    const old = getCookie(c, names.session(c));
    if (old) await auth.endSession(old);
    const { token, maxAge } = await auth.createSession(kind);
    setCookie(c, names.session(c), token, { ...cookie(c), maxAge });
  };
  const remember = (c: Ctx, token: string) => setCookie(c, names.visitor(c), token, { ...cookie(c), maxAge: VISITOR_DAYS * 86400 });
  const back = (c: Ctx, visitor: boolean, error?: string) => c.redirect(`${visitor || !atDashboard(c) ? "/" : "/admin"}${error ? `?error=${error}` : ""}`);

  // ---- Open to everyone ----
  app.get("/api/health", async (c) => { await db.query("SELECT 1"); return c.json({ ok: true }); });

  app.get("/api/status", async (c) => {
    const [assistant, who, onboarding, ghApp, logins, sharing, models, retention] = await Promise.all([
      store.get("assistant"), auth.owner(), store.get("onboarding"), github.app(), configured(), store.get("sharing"), store.get("models"), store.get("retention"),
    ]);
    const session = c.get("session");
    const rank = c.get("visitor")?.rank ?? 1;
    const visitorLogins = logins.filter((p) => p !== "github" || ghApp?.open);
    return c.json<Status>({
      dashboard: atDashboard(c), publicUrl: env.publicUrl, newRequests: session === "owner" ? await requests.unread() : 0,
      assistant, claimed: !!who, session: session ?? "none",
      owner: session === "owner" && who ? { label: who.label, provider: who.provider } : null,
      logins: who ? logins.filter((p) => p === who.provider) : logins,
      githubApp: session && ghApp ? { slug: ghApp.slug } : null,
      onboardingDone: onboarding.done,
      visitor: {
        chat: !!who && sharing.chat && !!models.main,
        access: ACCESS[rank], label: c.get("visitor")?.label ?? null,
        logins: visitorLogins,
        links: who && sharing.chat ? await visibleLinks(store, rank) : [],
        posts: who && sharing.chat ? await postLinks(new Reader(store, rank)) : [],
        contact: !!sharing.contact && rank >= { public: 1, known: 2, invited: 3, hidden: 9 }[sharing.contactVisibility],
        signIn: rank > 1 ? "none" : sharing.chatFor === "known" ? "required" : visitorLogins.length && (await new Reader(store, rank).hasMore()) ? "more" : "none",
        retentionDays: retention.days,
      },
    });
  });

  // ---- Setup, until somebody owns the instance ----
  app.post("/api/setup/unlock", async (c) => {
    const { code } = await read(c, z.strictObject({ code: z.string().trim().min(1).max(100) }));
    // 144 random bits cannot be guessed, and a shared attempt limit would let strangers lock the owner out.
    if (!(await auth.checkSetupCode(code))) throw new Problem(403, "setup_code_wrong");
    await signIn(c, "setup");
    return c.json({ ok: true });
  });

  // Also open to the owner: someone who signed in with Google can connect GitHub later.
  app.post("/api/setup/github/manifest", need("setup", "owner"), async (c) => {
    const { open } = await read(c, z.strictObject({ open: z.boolean() }));
    const state = await auth.createState("manifest", null, open);
    setCookie(c, names.state(c), state, { ...cookie(c), maxAge: 3600 });
    const { name } = await store.get("assistant");
    return c.json({
      action: `https://github.com/settings/apps/new?state=${state}`,
      manifest: JSON.stringify(github.manifest(name, open)),
    });
  });

  const takeState = async (c: Ctx, kind: "manifest" | LoginProvider) => {
    const state = c.req.query("state");
    const [mine, who] = (getCookie(c, names.state(c)) ?? "").split("~");
    deleteCookie(c, names.state(c), cookie(c));
    // Even a sign-in that fails has to lead back to the page it began on.
    return { visitor: who === "v", state: state && state === mine ? await auth.takeState(kind, state) : null };
  };

  app.get("/api/setup/github/callback", async (c) => {
    const code = c.req.query("code");
    const { state } = await takeState(c, "manifest");
    if (!c.get("session") || !state || !code) return back(c, false, "github_failed");
    try { await github.convertManifest(code, state.visitor /* created for visitors too */, await actor(c)); } catch (e) { return back(c, false, failure(e)); }
    return c.get("session") === "owner" ? c.redirect("/admin?installed=1") : back(c, false);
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
      const visitor = c.req.query("visitor") !== undefined;
      if (!visitor && !atDashboard(c)) throw new Problem(404, "not_found");
      if (!(await auth.owner()) && c.get("session") !== "setup") return back(c, visitor, "setup_required");
      const verifier = randomToken();
      const state = await auth.createState(provider, verifier, visitor);
      setCookie(c, names.state(c), visitor ? `${state}~v` : state, { ...cookie(c), maxAge: 3600 });
      try { return c.redirect(await signIns[provider].authorizeUrl(state, verifier, base(c))); } catch (e) { return back(c, visitor, failure(e)); }
    });

    app.get(`/api/auth/${provider}/callback`, async (c) => {
      const code = c.req.query("code");
      const { state, visitor } = await takeState(c, provider);
      if (!state?.verifier || !code || (!state.visitor && !atDashboard(c))) return back(c, visitor, "login_failed");
      let user: Identity;
      try { user = await signIns[provider].identify(code, state.verifier, base(c)); } catch (e) { return back(c, visitor, failure(e)); }

      if (state.visitor) {
        remember(c, await visitors.create({ identity: user }));
        return back(c, true);
      }
      const seen = { provider, subject: user.subject };
      if (c.get("session") === "setup" && (await auth.claim(user))) await store.audit(user.label, "instance.claimed", seen);
      const who = await auth.owner();
      if (who?.provider !== provider || who.subject !== user.subject) {
        await store.audit(user.label, "login.refused", seen);
        return back(c, false, "not_owner");
      }
      if (who.label !== user.label) await auth.rememberLabel(user.label);
      await signIn(c, "owner");
      await store.audit(user.label, "login", seen);
      return back(c, false);
    });
  }

  app.post("/api/auth/logout", async (c) => {
    const token = getCookie(c, names.session(c));
    if (token) await auth.endSession(token);
    deleteCookie(c, names.session(c), cookie(c));
    return c.json({ ok: true });
  });

  // ---- Settings ----
  const setting = <K extends SettingKey>(key: K, schema: z.ZodType<Settings[K]>, guard = owner, check?: (value: Settings[K]) => Promise<unknown>) => {
    app.get(`/api/settings/${key}`, guard, async (c) => c.json(await store.get(key)));
    app.put(`/api/settings/${key}`, guard, async (c) => {
      const value = await read(c, schema);
      await check?.(value);
      await store.set(key, value, await actor(c));
      return c.json(value);
    });
  };
  setting("assistant", Assistant, need("setup", "owner"));
  setting("rules", Rules);
  // A model without a saved connection would only fail later, in front of a visitor.
  setting("models", Models, owner, async (m) => { for (const ref of Object.values(m)) if (ref) await providers.connection(ref.provider); });
  setting("limits", Limits);
  setting("refresh", RefreshPlan);
  setting("sharing", Sharing);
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

  notifyRoutes(app, notifier, owner, actor);

  // ---- Repositories ----
  // Without zeros in front, because secrets and refreshes are named after it.
  const rowId = (c: Ctx) => String(BigInt(z.string().regex(/^\d{1,18}$/).parse(c.req.param("id"))));
  // The name may have changed at GitHub, and the button that adds repositories needs it.
  const repoList = async () => {
    const [list, app] = await Promise.all([github.list(), github.app()]);
    return { ...list, slug: app?.slug ?? null };
  };
  app.get("/api/repos", owner, async (c) => c.json(await repoList()));
  app.post("/api/repos/sync", owner, async (c) => {
    await github.sync();
    return c.json(await repoList());
  });
  app.put("/api/repos/:id", owner, async (c) => {
    const { visibility } = await read(c, z.strictObject({ visibility: z.enum(VISIBILITIES) }));
    const repo = await github.setVisibility(rowId(c), visibility);
    await store.audit((await actor(c)).label, "repo.visibility", { repo, visibility });
    return c.json({ ok: true });
  });
  app.put("/api/installations/:id", owner, async (c) => {
    const { trusted } = await read(c, z.strictObject({ trusted: z.boolean() }));
    const account = await github.setTrusted(rowId(c), trusted);
    await store.audit((await actor(c)).label, "installation.trust", { account, trusted });
    if (trusted) await github.sync();
    return c.json(await repoList());
  });

  // ---- Knowledge ----
  app.get("/api/knowledge", owner, async (c) => c.json(await knowledge.overview()));
  app.post("/api/knowledge/documents", owner, async (c) => {
    const { file, text, title } = await c.req.parseBody();
    if (file instanceof File) await knowledge.addDocument(file.name.slice(0, 200) || "Document", await readFile(file), (await actor(c)).label);
    else await knowledge.addDocument(z.string().trim().min(1).max(200).parse(title), z.string().parse(text), (await actor(c)).label);
    return c.json({ ok: true }, 202);
  });
  app.post("/api/knowledge/repos", owner, async (c) => {
    await knowledge.addRepos((await actor(c)).label);
    return c.json({ ok: true }, 202);
  });
  const visibility = z.enum(VISIBILITIES);
  const medium = (address: string) => { const account = mediumAccount(address); if (!account) throw new Problem(400, "medium_profile_only"); return account; };
  app.post("/api/knowledge/links", owner, async (c) => {
    const input = await read(c, z.strictObject({ address: z.string().max(500), visibility, /** Read what was published there too. */ articles: z.boolean().default(false) }));
    const by = (await actor(c)).label;
    const save = () => links.save(input.address, input.visibility, by, input.articles);
    // The feed is fetched first, so a mistyped address is not saved.
    if (input.articles) return c.json({ reading: await knowledge.addArticles(medium(input.address), by, save) });
    await save();
    return c.json({ reading: 0 });
  });
  app.post("/api/knowledge/links/:id/articles", owner, async (c) => {
    const id = rowId(c);
    medium(await links.address(id));
    await db.query("UPDATE links SET articles = true WHERE id = $1", [id]);
    return c.json({ reading: (await refresh.run(`link:${id}`, (await actor(c)).label))[0]!.changed });
  });
  app.get("/api/knowledge/feeds", owner, async (c) => c.json(await refresh.list()));
  app.post("/api/knowledge/refresh", owner, async (c) => {
    const { id } = await read(c, z.strictObject({ id: z.string().regex(/^(repos|link:\d{1,18})$/).nullable().default(null) }));
    return c.json(await refresh.run(id, (await actor(c)).label));
  });
  app.put("/api/knowledge/links/:id", owner, async (c) => {
    await links.show(rowId(c), await read(c, z.strictObject({ visibility: visibility.optional(), posts: visibility.optional(), stats: visibility.optional() })), (await actor(c)).label);
    return c.json({ ok: true });
  });
  app.put("/api/knowledge/links/:id/account", owner, async (c) => {
    const id = rowId(c), by = (await actor(c)).label;
    await instagram.connect(id, (await read(c, z.strictObject({ token: z.string().trim().min(20).max(1000) }))).token, by);
    return c.json((await refresh.run(`link:${id}`, by))[0]);
  });
  app.delete("/api/knowledge/links/:id/account", owner, async (c) => {
    await instagram.disconnect(rowId(c), (await actor(c)).label);
    return c.json({ ok: true });
  });
  app.delete("/api/knowledge/links/:id", owner, async (c) => {
    await links.remove(rowId(c), (await actor(c)).label);
    return c.json({ ok: true });
  });
  app.delete("/api/knowledge/sources/:id", owner, async (c) => {
    await knowledge.removeSource(rowId(c), (await actor(c)).label);
    return c.json({ ok: true });
  });
  app.post("/api/knowledge/review", owner, async (c) => {
    const { ids, ...input } = await read(c, z.discriminatedUnion("decision", [
      z.strictObject({ decision: z.literal("approve"), ids: factIds, visibility: z.enum(VISIBILITIES) }),
      z.strictObject({ decision: z.literal("reject"), ids: factIds }),
    ]));
    await knowledge.review(ids, input.decision === "approve" ? { approve: input.visibility } : "reject", (await actor(c)).label);
    return c.json({ ok: true });
  });
  app.put("/api/knowledge/entities/:id", owner, async (c) => {
    const input = await read(c, z.strictObject({ name: z.string().trim().min(1).max(200).optional(), visibility: z.enum(VISIBILITIES).optional() }));
    await knowledge.updateEntity(rowId(c), input, (await actor(c)).label);
    return c.json({ ok: true });
  });
  app.delete("/api/knowledge/entities/:id", owner, async (c) => { await knowledge.removeEntity(rowId(c), (await actor(c)).label); return c.json({ ok: true }); });
  app.post("/api/knowledge/entities/:id/restore", owner, async (c) => { await knowledge.restoreEntity(rowId(c), (await actor(c)).label); return c.json({ ok: true }); });
  app.post("/api/knowledge/sort", owner, async (c) => c.json({ changes: await knowledge.suggestTypes() }));
  app.put("/api/knowledge/sort", owner, async (c) => {
    const { changes } = await read(c, z.strictObject({ changes: z.array(z.strictObject({ id: z.string().regex(/^\d{1,18}$/), to: z.enum(CORE_ENTITY_TYPES) })).min(1).max(500) }));
    await knowledge.retype(changes, (await actor(c)).label);
    return c.json({ ok: true });
  });
  app.put("/api/knowledge/types", owner, async (c) => {
    const { approved, ...type } = await read(c, z.strictObject({ kind: z.enum(["entity", "relation"]), name: z.string().max(40), approved: z.boolean() }));
    await knowledge.decideType(type, approved, (await actor(c)).label);
    return c.json({ ok: true });
  });

  app.get("/api/audit", owner, async (c) =>
    c.json(await store.auditLog(z.string().regex(/^\d{1,18}$/).optional().parse(c.req.query("before")))));

  // ---- Conversations, for the owner only ----
  app.get("/api/settings/retention", owner, async (c) => c.json(await store.get("retention")));
  app.put("/api/settings/retention", owner, async (c) => {
    const value = await read(c, Retention);
    await conversations.setRetention(value, (await actor(c)).label);
    return c.json(value);
  });
  app.get("/api/today", owner, async (c) => c.json(await today.read(z.coerce.number().pipe(z.union([z.literal(1), z.literal(7), z.literal(30)])).parse(c.req.query("days") ?? 7))));
  app.put("/api/today/gaps/:id/done", owner, async (c) => { await today.finishGap(rowId(c)); return c.json({ ok: true }); });
  app.post("/api/today/gaps/:id/answer", owner, async (c) => {
    const id = rowId(c), { text } = await read(c, z.strictObject({ text: z.string().trim().min(1).max(2000) }));
    const [gap] = await db.query("SELECT question FROM gaps WHERE id = $1", [id]);
    if (!gap) throw new Problem(404, "not_found");
    // The question was written by a model from a visitor's words. Only the owner's answer becomes a source, the question is just its title.
    await knowledge.addDocument(gap.question, text, (await actor(c)).label);
    await today.finishGap(id);
    return c.json({ ok: true }, 202);
  });
  app.put("/api/today/conversations/:id/done", owner, async (c) => { await today.finishNote(z.uuid().parse(c.req.param("id"))); return c.json({ ok: true }); });
  app.get("/api/conversations", owner, async (c) =>
    c.json(await conversations.list(z.string().regex(CURSOR).optional().parse(c.req.query("before")), {
      text: z.string().max(200).optional().parse(c.req.query("q")), only: z.enum(CONVERSATION_FILTERS).optional().parse(c.req.query("only")),
    })));
  app.post("/api/conversations/actions", owner, async (c) => {
    await conversations.act(await read(c, ConversationAction), (await actor(c)).label);
    return c.json({ ok: true });
  });
  app.get("/api/conversations/:id", owner, async (c) => c.json(await conversations.get(z.uuid().parse(c.req.param("id")))));
  app.delete("/api/conversations/:id", owner, async (c) => {
    await conversations.remove(z.uuid().parse(c.req.param("id")), (await actor(c)).label);
    return c.json({ ok: true });
  });

  // ---- Chat ----
  app.get("/api/chat", async (c) => {
    const visitor = c.get("visitor");
    const { chat: open, chatFor } = await store.get("sharing");
    return c.json(visitor && open && (chatFor === "everyone" || visitor.rank > 1) ? await chat.latest(visitor) : null);
  });
  app.post("/api/chat", async (c) => {
    const { text, conversation } = await read(c, z.strictObject({ text: z.string().trim().min(1).max(MAX_MESSAGE), conversation: z.uuid().nullable() }));
    const { chat: open, chatFor } = await store.get("sharing");
    if (!open) throw new Problem(404, "not_found");
    if (chatFor === "known" && (c.get("visitor")?.rank ?? 1) < 2) throw new Problem(401, "visitor_sign_in");
    // The address is only needed to count, so it is not kept in readable form.
    const address = sha256(`${env.secret}:${clientIp(c)}`);
    let visitor = c.get("visitor");
    if (!visitor) {
      await chat.admit(address);
      const token = await visitors.create();
      remember(c, token);
      visitor = (await visitors.find(token))!;
    }
    const [ghApp, canLogin] = await Promise.all([github.app(), configured()]);
    const answer = await chat.start({ ...visitor, more: canLogin.some((p) => p !== "github" || ghApp?.open) }, address, text, conversation);
    c.header("content-type", "application/x-ndjson");
    c.header("x-accel-buffering", "no");
    return stream(c, async (out) => {
      const stop = new AbortController();
      out.onAbort(() => stop.abort());
      for await (const event of answer.run(stop.signal)) await out.write(`${JSON.stringify(event)}\n`);
    });
  });
  app.post("/api/requests", async (c) => {
    const input = await read(c, RequestInput);
    const visitor = c.get("visitor");
    const sharing = await store.get("sharing");
    if (!visitor || !sharing.chat || !sharing.requests) throw new Problem(404, "not_found");
    if (sharing.chatFor === "known" && visitor.rank < 2) throw new Problem(401, "visitor_sign_in");
    return c.json(await requests.create(visitor, sha256(`${env.secret}:${clientIp(c)}`), input));
  });
  app.get("/api/requests", owner, async (c) => c.json(await requests.list()));
  app.put("/api/requests/:id/seen", owner, async (c) => { await requests.seen(rowId(c)); return c.json(await requests.list()); });
  app.put("/api/requests/:id/closed", owner, async (c) => { await requests.close(rowId(c), (await actor(c)).label); return c.json(await requests.list()); });
  app.delete("/api/requests/:id", owner, async (c) => { await requests.remove(rowId(c), (await actor(c)).label); return c.json(await requests.list()); });
  app.put("/api/requests/:id", owner, async (c) => {
    await requests.answer(rowId(c), await read(c, RequestAnswer), (await actor(c)).label);
    return c.json(await requests.list());
  });
  app.get("/api/keys", owner, async (c) => c.json(await keys.list()));
  app.post("/api/keys", owner, async (c) => {
    const { label } = await read(c, z.strictObject({ label: z.string().trim().min(1).max(80) }));
    return c.json({ key: await keys.create(label, (await actor(c)).label) });
  });
  app.delete("/api/keys/:id", owner, async (c) => {
    await keys.remove(rowId(c), (await actor(c)).label);
    return c.json({ ok: true });
  });
  app.post("/api/visitor/leave", async (c) => {
    const token = getCookie(c, names.visitor(c));
    if (token) await visitors.forget(token);
    deleteCookie(c, names.visitor(c), cookie(c));
    return c.json({ ok: true });
  });

  app.get("/api/invites", owner, async (c) => c.json(await visitors.invites()));
  app.post("/api/invites", owner, async (c) => {
    const { label, days } = await read(c, z.strictObject({ label: z.string().trim().min(1).max(80), days: z.number().int().min(1).max(365) }));
    const token = await visitors.invite(label, days);
    await store.audit((await actor(c)).label, "invite.created", { label });
    // Shown once. After the #, so it stays out of server logs and referrers.
    return c.json({ url: `${env.publicUrl}/#invite=${token}` });
  });
  app.delete("/api/invites/:id", owner, async (c) => {
    const label = await visitors.withdraw(rowId(c));
    await store.audit((await actor(c)).label, "invite.withdrawn", { label });
    return c.json({ ok: true });
  });
  app.post("/api/invites/redeem", async (c) => {
    const { token } = await read(c, z.strictObject({ token: z.string().max(100) }));
    const visitor = await visitors.redeem(token);
    if (!visitor) throw new Problem(404, "invite_invalid");
    remember(c, visitor);
    return c.json({ ok: true });
  });

  // ---- MCP: without a key only what everyone may see, with one of the owner's keys everything. Cookies count for nothing here ----
  const mcp = mcpHandler(store, VERSION);
  const mcpCalls = new RateLimit(60, 60_000);
  for (const path of MCP_PATHS) app.use(path, cors({ origin: "*", exposeHeaders: ["retry-after", "www-authenticate"] }), small);
  for (const path of MCP_PATHS) app.all(path, async (c) => {
    const auth = c.req.header("authorization");
    if (auth === undefined && (path === "/mcp/owner" || !(await store.get("sharing")).mcp)) {
      c.header("www-authenticate", oauth.challenge(path, false));
      throw new Problem(401, "key_required");
    }
    if (!mcpCalls.take(clientIp(c))) {
      c.header("retry-after", "60");
      throw new Problem(429, "too_many_requests");
    }
    if (auth !== undefined) {
      // A wrong key is refused rather than treated as a stranger, so a typing error never looks like missing data.
      const label = await keys.find(/^Bearer ((?:mme|owm|mma)_[\w-]{43})$/i.exec(auth.trim())?.[1] ?? "");
      if (label === null) { c.header("www-authenticate", oauth.challenge(path, true)); throw new Problem(401, "key_invalid"); }
      return mcpHandler(store, VERSION, { by: `MCP: ${label}`, requests, conversations, today, refresh, knowledge }).fetch(c.req.raw);
    }
    return mcp.fetch(c.req.raw);
  });

  // ---- Connecting apps such as ChatGPT, which cannot send a key. Programs ask at the public address, the owner agrees in the dashboard ----
  const open = cors({ origin: "*" });
  const oauthCalls = new RateLimit(60, 60_000);
  const outside: MiddlewareHandler<Vars> = async (c, next) => {
    c.header("cache-control", "no-store");
    if (!oauthCalls.take(clientIp(c))) { c.header("retry-after", "60"); throw new OAuthError("temporarily_unavailable", 429); }
    await next();
  };
  app.use("/.well-known/*", open);
  for (const path of ["", ...MCP_PATHS] as const) app.get(`/.well-known/oauth-protected-resource${path}`, async (c) => c.json(oauth.resourceMetadata(path || "/mcp/owner", (await store.get("assistant")).name)));
  app.get("/.well-known/oauth-authorization-server", (c) => c.json(oauth.serverMetadata()));
  app.use("/oauth/register", open, small, outside);
  app.post("/oauth/register", async (c) => c.json(oauth.register(await c.req.json().catch(() => null)), 201));
  app.use("/oauth/token", open, small, outside);
  app.post("/oauth/token", async (c) => c.json(await oauth.token(await c.req.parseBody().catch(() => { throw new OAuthError("invalid_request"); }))));
  app.get("/oauth/authorize", (c) => {
    if (!atDashboard(c)) throw new Problem(404, "not_found");
    c.header("cache-control", "no-store");
    try { return c.redirect(oauth.authorize(c.req.query())); } catch (e) { return back(c, false, failure(e)); }
  });
  const Connect = z.strictObject({ request: z.string().max(8000) });
  app.post("/api/connect/look", owner, async (c) => c.json(oauth.look((await read(c, Connect)).request)));
  app.post("/api/connect", owner, async (c) => {
    const { request, allow } = await read(c, Connect.extend({ allow: z.boolean() }));
    return c.json({ location: await oauth.decide(request, allow, (await actor(c)).label) });
  });

  app.all("/api/*", () => { throw new Problem(404, "not_found"); });
  return { app, auth, store, knowledge, conversations, notifier, refresh, telegram };
}

const failure = (e: unknown) => {
  if (e instanceof Problem) return e.code;
  console.error(e);
  return "internal";
};

/** What the public address answers when the dashboard has its own. */
const VISITOR_API = /^\/api\/(health|status|chat|requests|invites\/redeem|visitor\/leave|auth\/(github|google)\/(start|callback))$/;
const ACCESS = { 1: "public", 2: "known", 3: "invited" } as const;
const factIds = z.array(z.string().regex(/^\d{1,18}$/)).min(1).max(1000);

async function readFile(file: File) {
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (new TextDecoder("latin1").decode(bytes.subarray(0, 5)) === "%PDF-") {
    try { return (await extractText(bytes, { mergePages: true })).text; } catch { throw new Problem(400, "document_unreadable"); }
  }
  // Plain text, Markdown and CSV. Anything else is not valid UTF-8 or carries NUL bytes.
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    if (!text.includes("\0")) return text;
  } catch { /* reported below */ }
  throw new Problem(400, "document_unreadable");
}

/** At most `max` calls per caller in each window. */
class RateLimit {
  private counts = new Map<string, number>();
  private resetAt = 0;
  constructor(private max: number, private ms: number) {}
  take(caller: string, now = Date.now()) {
    if (now >= this.resetAt) { this.counts.clear(); this.resetAt = now + this.ms; }
    const count = (this.counts.get(caller) ?? 0) + 1;
    this.counts.set(caller, count);
    return count <= this.max;
  }
}
