import { expect, test } from "vitest";
import { MAX_ASSISTANT_NAME, suggestedName } from "../src/shared/schema.js";
import { whose } from "../src/web/whose.js";

test("an assistant is named after its person", () => {
  expect(suggestedName("Ada Lovelace")).toBe("Mostly Ada");
  expect(suggestedName("  ")).toBe("Mostly Me");
  expect(suggestedName("x".repeat(80))).toHaveLength(MAX_ASSISTANT_NAME);
});

test("a Turkish name gets the ending its last vowel asks for", () => {
  const all = { "Nevzat Çırak": "Nevzat Çırak'ın", Ada: "Ada'nın", "Ayşe Gül": "Ayşe Gül'ün", Osman: "Osman'ın", Ali: "Ali'nin", Umut: "Umut'un", Işık: "Işık'ın", Banu: "Banu'nun" };
  for (const [name, expected] of Object.entries(all)) expect(whose(name, "tr")).toBe(expected);
  expect(whose("Ada", "en")).toBe("Ada");
});
