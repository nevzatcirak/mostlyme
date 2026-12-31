import { createCipheriv, createDecipheriv, createHash, createSign, hkdfSync, randomBytes } from "node:crypto";

export const randomToken = (bytes = 32) => randomBytes(bytes).toString("base64url");
export const sha256 = (value: string) => createHash("sha256").update(value).digest("base64url");

/** AES-256-GCM. The label is authenticated, so a ciphertext cannot be moved to another name. */
export class Vault {
  private key: Buffer;
  constructor(secret: string) {
    // The project's first name. Changing it would make every stored key unreadable.
    this.key = Buffer.from(hkdfSync("sha256", secret, "openwhoami", "vault-v1", 32));
  }
  seal(label: string, plain: string) {
    const iv = randomBytes(12);
    const cipher = createCipheriv("aes-256-gcm", this.key, iv).setAAD(Buffer.from(label));
    const body = Buffer.concat([cipher.update(plain, "utf8"), cipher.final()]);
    return ["v1", iv, cipher.getAuthTag(), body].map((p) => (typeof p === "string" ? p : p.toString("base64url"))).join(".");
  }
  open(label: string, sealed: string) {
    const [version, iv, tag, body] = sealed.split(".");
    if (version !== "v1" || !iv || !tag || body === undefined) throw new Error("Unknown secret format");
    const decipher = createDecipheriv("aes-256-gcm", this.key, Buffer.from(iv, "base64url"), { authTagLength: 16 })
      .setAAD(Buffer.from(label)).setAuthTag(Buffer.from(tag, "base64url"));
    return Buffer.concat([decipher.update(Buffer.from(body, "base64url")), decipher.final()]).toString("utf8");
  }
}

export function signAppJwt(clientId: string, pem: string, now = Date.now()) {
  const enc = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64url");
  const iat = Math.floor(now / 1000) - 60;
  const head = `${enc({ alg: "RS256", typ: "JWT" })}.${enc({ iat, exp: iat + 600, iss: clientId })}`;
  return `${head}.${createSign("RSA-SHA256").update(head).sign(pem, "base64url")}`;
}
