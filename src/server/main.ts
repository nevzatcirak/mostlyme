import { existsSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { serve } from "@hono/node-server";
import { serveStatic } from "@hono/node-server/serve-static";
import { createApp } from "./app.js";
import { openDb } from "./db.js";
import { loadEnv } from "./env.js";

if (existsSync(".env")) process.loadEnvFile(".env");
const env = loadEnv();
const db = await openDb(env.databaseUrl, env.dataDir);
const { app, auth } = createApp(env, db);

const web = fileURLToPath(new URL("../web", import.meta.url));
const index = join(web, "index.html");
if (existsSync(index)) {
  const html = readFileSync(index, "utf8");
  app.use("*", serveStatic({ root: relative(process.cwd(), web) || "." }));
  app.get("*", (c) => c.html(html));
}

const server = serve({ fetch: app.fetch, port: env.port });
console.log(`OpenWhoami is running at ${env.publicUrl}`);
const code = await auth.issueSetupCode();
if (code) console.log(`\n  Nobody owns this instance yet. Open the address above and enter this setup code:\n\n    ${code}\n`);

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.once(signal, () => {
    server.close(() => void db.close().finally(() => process.exit(0)));
    setTimeout(() => process.exit(0), 5000).unref();
  });
}
