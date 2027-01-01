import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { exportData, importData } from "../src/server/backup.js";
import { createApp } from "../src/server/app.js";
import { openDb } from "../src/server/db.js";
import { readSecretFiles } from "../src/server/env.js";
import { Browser, http, URL_, useWorld, w } from "./harness.js";

useWorld();
const SECRET = "x".repeat(32);

test("an export fills a new instance, with the same owner, facts and keys", async () => {
  const owner = await new Browser().own();
  await owner.put("/api/providers/anthropic", { apiKey: "sk-very-secret" });
  w.answer = () => [{ subject: "OWNER", relation: "works_at", object: "Acme", object_type: "organization", value: "Engineer", confidence: 1, quote: "Engineer at Acme" }];
  await owner.put("/api/settings/models", { ...(await owner.json("/api/settings/models")), main: { provider: "anthropic", model: "m1" } });
  const form = new FormData();
  form.set("title", "CV"); form.set("text", "Engineer at Acme");
  const read = await w.api.app.request(`${URL_}/api/knowledge/documents`, { method: "POST", body: form, headers: { origin: URL_, cookie: [...owner.jar].map(([k, v]) => `${k}=${v}`).join("; ") } });
  expect(read.status).toBeLessThan(300);
  await expect.poll(async () => (await owner.json("/api/knowledge")).facts.length).toBe(1);
  await owner.post("/api/invites", { label: "Acme", days: 7 });
  const before = await owner.json("/api/knowledge");

  const text = await exportData(w.db, SECRET);
  expect(text).not.toContain("sk-very-secret");
  const db = await openDb("");
  try {
    await expect(importData(db, "y".repeat(32), text)).rejects.toThrow("different MOSTLYME_SECRET");
    await expect(importData(db, SECRET, text.replace(/"schema":\d+/, '"schema":1'))).rejects.toThrow("older version");
    await expect(importData(db, SECRET, "{}")).rejects.toThrow("not a MostlyMe export");
    expect(await importData(db, SECRET, text)).toBeGreaterThan(10);
    // The same again, apart from the order of rows.
    const sorted = (s: string) => { const b = JSON.parse(s); return Object.fromEntries(Object.entries(b.tables).map(([k, v]) => [k, (JSON.parse(v as string) as object[]).map((r) => JSON.stringify(r)).sort()])); };
    expect(sorted(await exportData(db, SECRET))).toEqual(sorted(text));
    await expect(importData(db, SECRET, text)).rejects.toThrow("has an owner already");

    // The old sign-in ended. The same account signs in, finds everything, and new rows get new numbers.
    w.api = createApp({ publicUrl: URL_, secret: SECRET }, db, http);
    expect((await owner.go("/api/knowledge")).status).toBe(401);
    const again = new Browser();
    await again.login("github");
    expect(await again.json("/api/knowledge")).toEqual(before);
    expect((await again.post("/api/invites", { label: "Next", days: 7 })).status).toBe(200);
    expect(await again.json("/api/providers/anthropic/models")).toEqual(["m1", "m2"]);
    expect((w.calls.at(-1)!.init.headers as any)["x-api-key"]).toBe("sk-very-secret");
  } finally { await db.close(); }
});

test("secrets can come from files", () => {
  const dir = mkdtempSync(join(tmpdir(), "mm-")), file = join(dir, "s");
  try {
    writeFileSync(file, `${SECRET}\n`);
    const env: NodeJS.ProcessEnv = { MOSTLYME_SECRET_FILE: file };
    readSecretFiles(env);
    expect(env.MOSTLYME_SECRET).toBe(SECRET);
    expect(() => readSecretFiles({ PGPASSWORD_FILE: file, PGPASSWORD: "x" })).toThrow("not both");
    writeFileSync(file, "");
    expect(() => readSecretFiles({ PGPASSWORD_FILE: file })).toThrow("empty");
  } finally { rmSync(dir, { recursive: true }); }
});
