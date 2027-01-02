import { readFileSync } from "node:fs";
import { expect, test } from "vitest";
import { LOCALES } from "../src/shared/schema.js";

const load = (l: string): Record<string, string> => JSON.parse(readFileSync(`src/web/locales/${l}.json`, "utf8"));
const slots = (s: string) => [...s.matchAll(/\{\w+\}/g)].map((m) => m[0]).sort();

test.each(LOCALES)("%s has every message, with the same placeholders", (locale) => {
  const en = load("en"), other = load(locale);
  expect(Object.keys(other).sort()).toEqual(Object.keys(en).sort());
  for (const key of Object.keys(en)) expect(slots(other[key]!), key).toEqual(slots(en[key]!));
});

test("every error code the server sends has a message", () => {
  const en = load("en");
  const source = ["app", "conversations", "extract", "github", "google", "keys", "knowledge", "llm", "oauth", "providers", "requests"].map((f) => readFileSync(`src/server/${f}.ts`, "utf8")).join("\n");
  const codes = [...source.matchAll(/new Problem\(\d+, "(\w+)"|back\(c, \w+, "(\w+)"\)/g)].map((m) => m[1] ?? m[2]);
  expect(codes.length).toBeGreaterThan(10);
  for (const code of new Set(codes)) expect(en, code).toHaveProperty([`error.${code}`]);
});
