import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { randomBytes } from "node:crypto";

export type Env = { publicUrl: string; port: number; databaseUrl: string; dataDir: string; secret: string; trustedProxies: number };

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const port = Number(source.PORT || 3000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("PORT must be a port number");
  const url = new URL(source.PUBLIC_URL || `http://localhost:${port}`);
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error("PUBLIC_URL must be an http(s) address");
  if (url.pathname !== "/" || url.search || url.hash) throw new Error("PUBLIC_URL must not contain a path");
  const trustedProxies = Number(source.TRUSTED_PROXIES || 0);
  if (!Number.isInteger(trustedProxies) || trustedProxies < 0) throw new Error("TRUSTED_PROXIES must be the number of proxies in front of this server");
  const dataDir = resolve(source.DATA_DIR || "./data");
  return {
    publicUrl: url.origin, port, dataDir, trustedProxies,
    databaseUrl: source.DATABASE_URL || "",
    secret: source.OPENWHOAMI_SECRET ? checkSecret(source.OPENWHOAMI_SECRET) : fileSecret(dataDir),
  };
}

function checkSecret(value: string) {
  if (value.length < 32) throw new Error("OPENWHOAMI_SECRET must be at least 32 characters. Try: openssl rand -hex 32");
  return value;
}

function fileSecret(dataDir: string) {
  mkdirSync(dataDir, { recursive: true, mode: 0o700 });
  const file = join(dataDir, "secret.key");
  try {
    writeFileSync(file, randomBytes(32).toString("hex"), { mode: 0o600, flag: "wx" });
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code !== "EEXIST") throw e;
  }
  return checkSecret(readFileSync(file, "utf8").trim());
}
