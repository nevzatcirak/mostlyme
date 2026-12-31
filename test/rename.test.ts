import { expect, test } from "vitest";
import { Vault } from "../src/server/crypto.js";
import { loadEnv } from "../src/server/env.js";

// Installations from before the rename must keep working after an update.
test("the secret's old name still works, and keys sealed before the rename still open", () => {
  const old = "s".repeat(32);
  expect(loadEnv({ OPENWHOAMI_SECRET: old }).secret).toBe(old);
  expect(loadEnv({ OPENWHOAMI_SECRET: old, MOSTLYME_SECRET: "n".repeat(32) }).secret).toBe("n".repeat(32));
  expect(new Vault(old).open("provider:x", "v1.ud5_FcdBrV_wgU9S.U2PLRaxWGlh4UKSo5aiBUw.pNaKW1U6YAYB")).toBe("sk-before");
});
