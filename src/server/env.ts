import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { randomBytes } from "node:crypto";

export type Env = {
  publicUrl: string; port: number;
  /** Set when the dashboard has its own address and port. The public one then serves only the assistant. */
  adminUrl?: string; adminPort?: number;
  databaseUrl: string; dataDir: string; secret: string; trustedProxies: number;
};

/** Container platforms hand out secrets as files. `NAME_FILE` is read into `NAME`, as the official database images do. */
export function readSecretFiles(source: NodeJS.ProcessEnv = process.env) {
  for (const name of ["MOSTLYME_SECRET", "PGPASSWORD", "DATABASE_URL"]) {
    const file = source[`${name}_FILE`];
    if (!file) continue;
    if (source[name]) throw new Error(`Set ${name} or ${name}_FILE, not both`);
    source[name] = readFileSync(file, "utf8").trim();
    if (!source[name]) throw new Error(`${name}_FILE is empty`);
  }
}

export function loadEnv(source: NodeJS.ProcessEnv = process.env): Env {
  const port = Number(source.PORT || 3000);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error("PORT must be a port number");
  const publicUrl = origin("PUBLIC_URL", source.PUBLIC_URL || `http://localhost:${port}`);
  const adminUrl = source.ADMIN_URL ? origin("ADMIN_URL", source.ADMIN_URL) : undefined;
  const adminPort = adminUrl ? Number(source.ADMIN_PORT || 3001) : undefined;
  if (adminUrl === publicUrl) throw new Error("ADMIN_URL must differ from PUBLIC_URL");
  if (adminPort !== undefined && (!Number.isInteger(adminPort) || adminPort < 1 || adminPort > 65535 || adminPort === port)) throw new Error("ADMIN_PORT must be a port number other than PORT");
  const trustedProxies = Number(source.TRUSTED_PROXIES || 0);
  if (!Number.isInteger(trustedProxies) || trustedProxies < 0) throw new Error("TRUSTED_PROXIES must be the number of proxies in front of this server");
  // The second name is from before the project was renamed.
  const secret = source.MOSTLYME_SECRET || source.OPENWHOAMI_SECRET;
  const dataDir = resolve(source.DATA_DIR || "./data");
  return {
    publicUrl, port, adminUrl, adminPort, dataDir, trustedProxies,
    databaseUrl: source.DATABASE_URL || "",
    secret: secret ? checkSecret(secret) : fileSecret(dataDir),
  };
}

function origin(name: string, value: string) {
  const url = new URL(value);
  if (url.protocol !== "http:" && url.protocol !== "https:") throw new Error(`${name} must be an http(s) address`);
  if (url.pathname !== "/" || url.search || url.hash) throw new Error(`${name} must not contain a path`);
  return url.origin;
}

function checkSecret(value: string) {
  if (value.length < 32) throw new Error("MOSTLYME_SECRET must be at least 32 characters. Try: openssl rand -hex 32");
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
