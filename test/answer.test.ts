import { AIMessage } from "@langchain/core/messages";
import { expect, test } from "vitest";
import type { ChatEvent } from "../src/shared/schema.js";
import { Browser, useWorld, w } from "./harness.js";

useWorld();

test("an answer with a component is streamed, saved and carries only real citations", async () => {
  const b = new Browser();
  b.open = true;
  await b.own();
  await b.put("/api/providers/anthropic", { apiKey: "k" });
  await b.put("/api/settings/models", { main: { provider: "anthropic", model: "main" }, fast: { provider: "anthropic", model: "fast" }, fallback: { provider: "anthropic", model: "backup" } });
  await b.put("/api/settings/sharing", { chat: true, mcp: false, contact: "", contactVisibility: "hidden" });
  w.answer = () => [{ subject: "OWNER", relation: "knows", object: "Go", object_type: "skill", confidence: 1, quote: "Skill Go" }];
  await w.api.knowledge.addDocument("cv", "Skill Go", "ada");
  await w.api.knowledge.idle();
  const k = await b.json("/api/knowledge");
  await b.post("/api/knowledge/review", { decision: "approve", visibility: "public", ids: k.facts.map((f: any) => f.id) });
  await b.put(`/api/knowledge/entities/${k.entities.find((e: any) => e.owner).id}`, { visibility: "public" });
  const asked: string[] = [];
  const ask = async () => {
    const res = await new Browser().post("/api/chat", { text: "Skills?", conversation: null });
    const events = (await res.text()).trim().split("\n").map((l) => JSON.parse(l) as ChatEvent);
    return { events, text: events.flatMap((e) => (e.type === "text" ? [e.text] : [])).join(""), facts: events.flatMap((e) => (e.type === "facts" ? e.facts : [])), error: events.find((e) => e.type === "error")?.error };
  };
  const skills = (ids: string) => (model: string, m: any[]) => {
    asked.push(model);
    if (model === "fast") return "HANDOVER";
    if (m.at(-1)!.type !== "tool") return new AIMessage({ content: "", tool_calls: [{ name: "get_profile", args: {}, id: "c1" }] });
    const id = JSON.parse(m.at(-1)!.text).skills[0].id;
    return `Skills below.\n\n\`\`\`openui-lang\nroot = Answer([s])\ns = Skills("Skills", [g])\ng = Group("Languages", ["Go"], ${ids.replaceAll("REAL", id)})\n\`\`\``;
  };
  w.say = skills('["REAL", "f424242"]');
  const answer = await ask();
  expect(answer.error).toBeUndefined();
  expect(answer.facts.map((f) => f.object)).toEqual(["Go"]);
  expect(answer.text).not.toContain("f424242");
  expect(answer.text).toContain(`["${answer.facts[0]!.id}", ""]`);
  expect(asked).toEqual(["fast", "main", "main"]);
  // The small model cannot draw components: it hands over, and a failing main model still lets the backup answer before any words.
  w.say = (model) => { if (model === "fast") return "HANDOVER"; if (model === "main") throw new Error("down"); return "From the backup."; };
  expect((await ask()).text).toBe("From the backup.");
  // A reload gives the same thing back.
  const bb = new Browser();
  w.say = skills('["REAL"]');
  const res = await bb.post("/api/chat", { text: "Skills?", conversation: null });
  const live = (await res.text()).trim().split("\n").map((l) => JSON.parse(l) as ChatEvent).flatMap((e) => (e.type === "text" ? [e.text] : [])).join("");
  expect((await bb.json("/api/chat")).messages[1].content).toBe(live);
});

