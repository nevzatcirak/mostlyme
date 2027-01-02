import { existsSync, readFileSync } from "node:fs";
import { isIP } from "node:net";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { serve } from "@hono/node-server";
import { getConnInfo } from "@hono/node-server/conninfo";
import { serveStatic } from "@hono/node-server/serve-static";
import { createApp } from "./app.js";
import { openDb } from "./db.js";
import { loadEnv, readSecretFiles } from "./env.js";

if (existsSync(".env")) process.loadEnvFile(".env");
readSecretFiles();
const env = loadEnv();
const db = await openDb(env.databaseUrl, env.dataDir);
const { app, auth, knowledge, conversations, notifier, refresh, telegram } = createApp(env, db, fetch, (c) => {
  // Each trusted proxy appends the address it saw, so count back from the end. The rest can be forged.
  const forwarded = c.req.header("x-forwarded-for")?.split(",").map((s) => s.trim()) ?? [];
  const seen = env.trustedProxies ? forwarded.at(-env.trustedProxies) : undefined;
  return (seen && isIP(seen) ? seen : undefined) || getConnInfo(c).remote.address || "unknown";
});
await knowledge.recover();
notifier.start();
telegram.start();
refresh.start();

const web = fileURLToPath(new URL("../web", import.meta.url));
const index = join(web, "index.html");
if (existsSync(index)) {
  const html = readFileSync(index, "utf8");
  app.use("*", serveStatic({ root: relative(process.cwd(), web) || "." }));
  // Only addresses that exist, so a guessed one is not answered with a page.
  for (const path of ["/", "/admin"]) app.get(path, (c) => c.html(html));
}

const server = serve({ fetch: app.fetch, port: env.port });
// The dashboard's own port. Its requests are marked here, so nothing in a request can claim to be one.
const dashboard = env.adminPort ? serve({ fetch: (req, bindings) => app.fetch(req, { ...bindings, dashboard: true }), port: env.adminPort }) : null;
const admin = `${env.adminUrl ?? env.publicUrl}/admin`;
console.log(`MostlyMe is running.\n  Assistant: ${env.publicUrl}\n  Dashboard: ${admin}`);
conversations.start();
const code = await auth.issueSetupCode();
if (code) console.log(`\n  Nobody owns this instance yet. Open ${admin} and enter this setup code:\n\n    ${code}\n`);

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    notifier.stop();
    refresh.stop();
    dashboard?.close();
    server.close(() => void Promise.all([conversations.stop(), notifier.idle(), telegram.stop()]).then(() => db.close()).finally(() => process.exit(0)));
    setTimeout(() => process.exit(0), 5000).unref();
  });
}
