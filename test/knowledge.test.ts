import { finder } from "../src/shared/find.js";
import { Client, StreamableHTTPClientTransport } from "@modelcontextprotocol/client";
import { expect, test } from "vitest";
import { CORE_ENTITY_TYPES, CORE_RELATIONS, type Knowledge, type Visibility } from "../src/shared/schema.js";
import { Browser, GOOGLE_CLIENT, URL_, useWorld, w } from "./harness.js";
import { Reader } from "../src/server/reader.js";

useWorld();

const CV = `Ada Lovelace
Analyst at Babbage & Co since 2019-03. Email ada@example.com, phone +44 20 7946 0958.
Skills: Go, Turk-
ish cooking, C++`;
const fact = (over: object) => ({
  subject: "OWNER", subject_type: null, relation: "works_at", object: "Babbage & Co", object_type: "organization", value: "Analyst",
  started: "2019-03", ended: null, confidence: 0.9, quote: "Analyst at Babbage & Co since 2019-03", ...over,
});
const skill = (object: string, quote = "Skills: Go") => fact({ relation: "knows", object, object_type: "skill", value: null, started: null, quote });

async function setup() {
  const b = await new Browser().own();
  await b.put("/api/providers/anthropic", { apiKey: "k" });
  await b.put("/api/settings/models", { main: { provider: "anthropic", model: "m1" }, fast: null, fallback: null });
  const upload = async (content: string | Uint8Array, name = "cv.txt") => {
    const form = new FormData();
    form.set("file", new File([content as BlobPart], name));
    const res = await w.api.app.request(`${URL_}/api/knowledge/documents`, { method: "POST", body: form, headers: { origin: URL_, cookie: [...b.jar].map(([k, v]) => `${k}=${v}`).join("; ") } });
    await w.api.knowledge.idle();
    return res;
  };
  const see = () => b.json("/api/knowledge") as Promise<Knowledge>;
  const approve = async (visibility: Visibility, pick: (f: Knowledge["facts"][number]) => boolean = () => true) =>
    b.post("/api/knowledge/review", { decision: "approve", visibility, ids: (await see()).facts.filter(pick).map((f) => f.id) });
  const share = () => b.put("/api/settings/sharing", { chat: false, mcp: true, contact: "https://ada.example", contactVisibility: "public" });
  return { b, upload, see, approve, share };
}
async function mcp(version?: "legacy") {
  const client = new Client({ name: "test", version: "1" }, version ? undefined : { versionNegotiation: { mode: "auto" } });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${URL_}/mcp`), { fetch: async (u, i) => w.api.app.request(String(u), i as RequestInit) }));
  return async (name: string, args = {}) => {
    const result: any = await client.callTool({ name, arguments: args });
    return JSON.parse(result.content[0].text);
  };
}

test("only what the document really says gets in, and all of it waits for the owner", async () => {
  const { upload, see, share } = await setup();
  w.answer = () => [
    fact({}), skill("Turkish cooking", "Turkish cooking"),
    skill("Rust", "Skills: Rust"), // invented quote
    skill("Haskell"), // real quote, invented name
    fact({ relation: "link", object: null, value: "ada@example.com", quote: "Email ada@example.com" }),
    fact({ relation: "link", object: null, value: "+44 20 7946 0958", quote: "phone +44 20 7946 0958" }),
    { nonsense: true },
  ];
  expect((await upload(CV)).status).toBe(202);
  const k = await see();
  expect(k.sources).toMatchObject([{ title: "cv.txt", status: "ready", found: 2, dropped: 5 }]);
  expect(k.facts.map((f) => [f.object, f.status, f.visibility, f.effective])).toEqual([
    ["Turkish cooking", "proposed", "hidden", "hidden"], ["Babbage & Co", "proposed", "hidden", "hidden"]]);
  expect(k.entities.every((e) => e.status === "proposed" && e.visibility === "hidden")).toBe(true);
  await share();
  const call = await mcp();
  expect(await call("get_profile")).toMatchObject({ name: null, about: [], skills: [] });
  expect(await call("search_facts", { query: "babbage" })).toEqual([]);
});

test("a second document may use the shorter name of something already known, but no unrelated one", async () => {
  const { upload, see } = await setup();
  w.answer = () => [fact({}), skill("Go")];
  await upload(CV);
  const short = "Lead at Babbage since 2021-01";
  w.answer = () => [fact({ object: "Babbage Co", value: "Lead", started: "2021-01", quote: short }), fact({ relation: "knows", object: "Go", object_type: "skill", value: null, started: null, quote: short })];
  await upload(`Ada Lovelace\n${short}`, "new.txt");
  const other = "Lead at Babbages Bakery since 2022-01";
  w.answer = () => [fact({ value: "Baker", quote: other })];
  await upload(`Ada Lovelace\n${other}`, "other.txt");
  expect((await see()).sources.find((s) => s.title === "other.txt")).toMatchObject({ found: 0, dropped: 1 });
  const k = await see();
  expect(k.sources.find((s) => s.title === "new.txt")).toMatchObject({ found: 1, dropped: 1 });
  expect(k.facts.filter((f) => f.object === "Babbage & Co").map((f) => f.value).sort()).toEqual(["Analyst", "Lead"]);
});

test.each([undefined, "legacy" as const])("approved facts reach MCP clients with what they rest on (%s)", async (version) => {
  const { b, upload, see, approve, share } = await setup();
  w.answer = () => [fact({}), skill("Go"), skill("C++", "cooking, C++")];
  await upload(CV);
  await approve("public", (f) => f.object !== "C++");
  expect((await approve("invited", (f) => f.object === "C++")).status).toBe(200);
  expect((await see()).facts.find((f) => f.object === "C++")).toMatchObject({ status: "approved", visibility: "invited" });
  const owner = (await see()).entities.find((e) => e.owner)!;
  await b.put(`/api/knowledge/entities/${owner.id}`, { name: "Ada Lovelace" });
  await share();
  const call = await mcp(version);
  expect(await call("get_profile")).toMatchObject({ name: "Ada Lovelace", contact: "https://ada.example", skills: [{ object: "Go" }] });
  expect(await call("get_experience")).toEqual([
    { subject: "Ada Lovelace", relation: "works_at", object: "Babbage & Co", detail: "Analyst", from: "2019-03", evidence: { basis: "self_declared" }, id: expect.stringMatching(/^f\d+$/) }]);
  expect(await call("search_facts", { query: "C++" })).toEqual([]);
  expect(await call("search_facts", { query: "BABBAGE" })).toHaveLength(1);
});

async function withRepo() {
  const s = await setup();
  w.gh.installations = [{ id: 1, account: { id: 7, login: "ada" } }];
  w.gh.repos = [{ id: 10, full_name: "ada/loom", private: false, html_url: "https://github.com/ada/loom" }, { id: 11, full_name: "ada/diary", private: true, html_url: "u" }];
  w.details = { "ada/loom": { info: { description: "Pattern compiler", topics: ["weaving"] }, languages: { Go: 9 }, readme: "Loom compiles patterns for looms." } };
  await s.b.post("/api/repos/sync");
  await s.b.put("/api/repos/10", { visibility: "public" });
  const importRepos = async () => { const r = await s.b.post("/api/knowledge/repos"); await w.api.knowledge.idle(); return r; };
  return { ...s, importRepos };
}

test("repositories become linked evidence, and hidden ones are never read", async () => {
  const { importRepos, approve, share, see, upload } = await withRepo();
  w.answer = () => [{ ...fact({}), subject: "PROJECT", relation: "description", object: null, value: "Compiles patterns", started: null, quote: "Loom compiles patterns" }];
  await importRepos();
  expect(w.calls.some((c) => c.url.includes("diary"))).toBe(false);
  await approve("public");
  await share();
  const call = await mcp();
  const [project] = await call("list_projects");
  expect(project).toMatchObject({ name: "loom", description: { text: "Pattern compiler", basis: "linked" }, link: { text: "https://github.com/ada/loom" }, uses: [{ text: "Go" }], role: [{ text: "built", basis: "linked" }] });
  const { facts } = await call("get_project", { id: project.id });
  expect(facts[0].evidence).toEqual({ basis: "linked", sources: [{ title: "ada/loom", url: "https://github.com/ada/loom", quote: "Repository: loom" }] });
  // A CV that names the project means this repository, not a second project.
  w.answer = () => [fact({ relation: "built", object: "Loom", object_type: "project", value: null, started: null, quote: "Built Loom" })];
  await upload("Built Loom in 2020", "more.txt");
  expect((await see()).entities.filter((e) => e.type === "project")).toHaveLength(1);
});

test("hiding, unsharing or losing a repository withdraws everything that rests on it", async () => {
  const { b, importRepos, approve, share, see } = await withRepo();
  await importRepos();
  await approve("public");
  await share();
  const call = await mcp();
  const count = async () => [(await call("list_projects")).length, (await call("search_facts", { query: "loom go pattern" })).length];
  expect(await count()).toEqual([1, 4]);
  await b.put("/api/repos/10", { visibility: "invited" });
  expect(await count()).toEqual([0, 0]);
  expect((await see()).facts.map((f) => [f.visibility, f.effective])).toEqual(Array(4).fill(["public", "invited"]));
  await b.put("/api/repos/10", { visibility: "public" });
  expect(await count()).toEqual([1, 4]);
  w.gh.repos = [];
  await b.post("/api/repos/sync");
  expect(await count()).toEqual([0, 0]);
});

test("a private source is mentioned without its name", async () => {
  const { b, upload, importRepos, approve, share } = await withRepo();
  await importRepos();
  w.answer = () => [skill("Go")];
  await upload(CV);
  // The same claim from the CV, plus a repository only invited people may see.
  await w.db.query("INSERT INTO evidence (fact_id, source_id, quote) SELECT f.id, s.id, 'Languages: Go' FROM facts f, sources s WHERE f.relation = 'knows' AND s.kind = 'repo'");
  await approve("public");
  await b.put("/api/repos/10", { visibility: "invited" });
  await share();
  const [found] = await (await mcp())("search_facts", { query: "knows" });
  expect(found).toMatchObject({ object: "Go", evidence: { basis: "private_source" } });
  expect(JSON.stringify(found)).not.toContain("loom");
});

test("the owner's decisions survive a new import", async () => {
  const { b, importRepos, see, approve } = await withRepo();
  await importRepos();
  const uses = (await see()).facts.find((f) => f.relation === "uses")!;
  await b.post("/api/knowledge/review", { decision: "reject", ids: [uses.id] });
  await approve("known", (f) => f.relation === "description");
  await importRepos();
  const after = (await see()).facts;
  expect(after).toHaveLength(4);
  expect(after.find((f) => f.id === uses.id)!.status).toBe("rejected");
  expect(after.find((f) => f.relation === "description")).toMatchObject({ status: "approved", visibility: "known" });
});

test("a decided entry is not widened by a later approval", async () => {
  const { upload, approve, see } = await setup();
  w.answer = () => [fact({}), skill("Go")];
  await upload(CV);
  await approve("invited", (f) => f.relation === "works_at");
  await approve("public", (f) => f.relation === "knows");
  const { facts, entities } = await see();
  expect(facts.find((f) => f.relation === "knows")).toMatchObject({ visibility: "public", effective: "invited" });
  expect(entities.find((e) => e.owner)!.visibility).toBe("invited");
});

test("a new kind of entry or relation needs a decision first", async () => {
  const { b, upload, approve, see } = await setup();
  w.answer = () => [skill("Go"), fact({ relation: "cooks", object: "Turkish cooking", object_type: "cuisine", value: null, started: null, quote: "Turkish cooking" })];
  await upload(CV);
  expect((await see()).proposals).toEqual([{ kind: "entity", name: "cuisine" }, { kind: "relation", name: "cooks" }]);
  expect(await (await approve("public")).json()).toEqual({ error: "type_undecided" });
  await b.put("/api/knowledge/types", { kind: "entity", name: "cuisine", approved: true });
  await b.put("/api/knowledge/types", { kind: "relation", name: "cooks", approved: false });
  expect((await see()).facts.find((f) => f.relation === "cooks")!.status).toBe("rejected");
  expect((await approve("public", (f) => f.relation === "knows")).status).toBe(200);
});

test("removing a source removes what only it supports", async () => {
  const { b, upload, approve, see } = await setup();
  w.answer = () => [fact({}), skill("Go")];
  await upload(CV, "a.txt");
  w.answer = () => [skill("Go")];
  await upload(CV, "b.txt");
  await approve("public");
  await b.go(`/api/knowledge/sources/${(await see()).sources.find((s) => s.title === "a.txt")!.id}`, { method: "DELETE" });
  const { facts, entities } = await see();
  expect(facts.map((f) => f.object)).toEqual(["Go"]);
  expect(entities.map((e) => e.name)).not.toContain("Babbage & Co");
});

test("the daily token limit stops imports, and the failure is shown", async () => {
  const { b, upload, see } = await setup();
  await b.put("/api/settings/limits", { dailyTokens: 1000, dailyMessagesPerVisitor: 1, modelCallsPerTurn: 1 });
  await upload(CV, "a.txt");
  await upload(CV, "b.txt");
  expect((await see()).sources.map((s) => [s.title, s.status, s.error])).toEqual([["a.txt", "ready", null], ["b.txt", "failed", "token_limit"]]);
});

test("unusable answers and files are reported", async () => {
  const { upload, see } = await setup();
  w.answer = () => "Sorry, I cannot do that.";
  await upload(CV);
  expect((await see()).sources[0]).toMatchObject({ status: "failed", error: "model_answer_unusable" });
  expect(await (await upload(new Uint8Array([0x89, 0x50, 0, 0xff]), "x.png")).json()).toEqual({ error: "document_unreadable" });
  expect(await (await upload("%PDF-1.4 broken", "x.pdf")).json()).toEqual({ error: "document_unreadable" });
  expect((await upload(new Uint8Array(6 * 1024 * 1024))).status).toBe(413);
});

test("MCP is off until the owner turns it on, and calls are limited", async () => {
  const { share } = await setup();
  const post = () => w.api.app.request(`${URL_}/mcp`, { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" }, body: '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' });
  expect((await post()).status).toBe(404);
  await share();
  for (let i = 0; i < 60; i++) expect((await post()).status).toBe(200);
  expect((await post()).status).toBe(429);
});

test("the built-in ontology matches the database", async () => {
  const names = async (kind: string) => (await w.db.query("SELECT name FROM ontology WHERE kind = $1 AND status = 'core' ORDER BY name", [kind])).map((r) => r.name);
  expect(await names("entity")).toEqual([...CORE_ENTITY_TYPES].sort());
  expect(await names("relation")).toEqual([...CORE_RELATIONS].sort());
});

test("the profile name comes from the document, never from the sign-in email", async () => {
  const b = new Browser();
  await b.unlock();
  await b.put("/api/setup/google", { clientId: GOOGLE_CLIENT, clientSecret: "google-secret" });
  await b.login("google");
  await b.put("/api/providers/anthropic", { apiKey: "k" });
  await b.put("/api/settings/models", { main: { provider: "anthropic", model: "m1" }, fast: null, fallback: null });
  const name = async (value: string, quote = value) => {
    w.answer = () => [fact({ relation: "full_name", object: null, value, started: null, quote }), skill("Go")];
    await w.api.knowledge.addDocument("cv", CV, "ada");
    await w.api.knowledge.idle();
    return (await b.json("/api/knowledge")).entities.find((e: any) => e.owner).name;
  };
  expect(await name("Someone Else", "Skills: Go")).toBe("Owner");
  expect(await name("Ada Lovelace")).toBe("Ada Lovelace");
  expect((await b.json("/api/knowledge")).facts.map((f: any) => f.relation)).toEqual(["knows"]);
});

test("contact details stay out of quotes and repository descriptions, and dates are not phone numbers", async () => {
  const { upload, see, importRepos } = await withRepo();
  w.answer = () => [skill("Go", "Skills: Go. Mail ada@example.com"), fact({ quote: "Analyst at Babbage & Co 2017 - 2020" }), fact({ object: "Acme", quote: "Acme 10.2017 - 09.2020" })];
  await upload("Skills: Go. Mail ada@example.com\nAnalyst at Babbage & Co 2017 - 2020\nAcme 10.2017 - 09.2020");
  expect((await see()).facts.map((f) => f.object).sort()).toEqual(["Acme", "Babbage & Co"]);
  w.answer = () => [];
  w.details["ada/loom"]!.info = { description: "Contact ada@example.com" };
  await importRepos();
  expect(JSON.stringify(await see())).not.toContain("ada@example.com");
});

test("C++ and C# are not the same thing", async () => {
  const { upload, see } = await setup();
  w.answer = () => [skill("C++", "Skills: C++"), skill("C#", "Skills: C#")];
  await upload("Skills: C#");
  expect((await see()).facts.map((f) => f.object)).toEqual(["C#"]);
});

test("a corrected end date comes back for review", async () => {
  const { upload, see, approve } = await setup();
  w.answer = () => [fact({})];
  await upload(CV);
  await approve("public");
  w.answer = () => [fact({ ended: "2025-12" })];
  await upload(CV, "new.txt");
  expect((await see()).facts.map((f) => [f.ended, f.status]).sort()).toEqual([[null, "approved"], ["2025-12", "proposed"]]);
});

test("an entry with a new name is the same one in the next document", async () => {
  const { b, upload, see, approve } = await setup();
  w.answer = () => [fact({})];
  await upload(CV);
  await approve("public");
  const acme = (await see()).entities.find((e) => e.name === "Babbage & Co")!;
  await b.put(`/api/knowledge/entities/${acme.id}`, { name: "Babbage (TUSAŞ)" });
  w.answer = () => [fact({ object: "Babbage (TUSAŞ)", value: "Adviser", quote: "Adviser at Babbage (TUSAŞ)" })];
  await upload("Adviser at Babbage (TUSAŞ)", "new.txt");
  const k = await see();
  expect(k.entities.filter((e) => !e.owner).map((e) => e.name)).toEqual(["Babbage (TUSAŞ)"]);
  expect(k.facts.map((f) => f.objectId)).toEqual([acme.id, acme.id]);
});

test("the search finds words in any order, whatever their marks", () => {
  const has = finder("tusas staj");
  expect(has("Avionik stajı", null, "TUSAŞ")).toBe(true);
  expect(has("TUSAŞ")).toBe(false);
  expect([finder("istanbul")("İSTANBUL"), finder("ISPARTA")("ısparta"), finder("  ")("anything"), finder("ç")("c")]).toEqual([true, true, true, true]);
});

test("a project that only comes up with one of the owner's is not listed as theirs", async () => {
  const { upload, approve, share } = await setup();
  w.answer = () => [fact({ relation: "built", object: "Loom", object_type: "project", value: null, started: null, quote: "Built Loom, part of Jacquard" }),
    fact({ subject: "Loom", subject_type: "project", relation: "part_of", object: "Jacquard", object_type: "project", value: null, started: null, quote: "Built Loom, part of Jacquard" })];
  await upload("Built Loom, part of Jacquard");
  await approve("public");
  await share();
  const call = await mcp();
  expect((await call("search_facts", { query: "Jacquard" })).length).toBe(1);
  expect((await call("list_projects")).map((p: any) => p.name)).toEqual(["Loom"]);
});

test("a project known only from a repository leaves with it", async () => {
  const { b, importRepos, approve, share } = await withRepo();
  w.details["ada/loom"]!.readme = "Built Secret Loom";
  w.answer = () => [fact({ relation: "built", object: "Secret Loom", object_type: "project", value: null, started: null, quote: "Built Secret Loom" })];
  await importRepos();
  await approve("public");
  await share();
  const call = await mcp();
  expect((await call("list_projects")).map((p: any) => p.name)).toEqual(["loom", "Secret Loom"]);
  await b.put("/api/repos/10", { visibility: "hidden" });
  expect(await call("list_projects")).toEqual([]);
});

test("signing in is offered when it would reveal the repository behind a public fact, not for what only invited people see", async () => {
  const { b, importRepos, approve, upload } = await withRepo();
  await importRepos();
  await approve("public");
  const offered = async () => (await new Reader(w.api.store, 1).hasMore());
  expect(await offered()).toBe(false);
  // The CV says the same, so the fact stays public when the repository does not.
  w.answer = () => [fact({ relation: "built", object: "Loom", object_type: "project", value: null, started: null, quote: "Built Loom" })];
  await upload("Built Loom in 2020", "more.txt");
  await approve("public");
  await b.put("/api/repos/10", { visibility: "invited" });
  expect(await offered()).toBe(false);
  await b.put("/api/repos/10", { visibility: "known" });
  expect(await offered()).toBe(true);
  expect(await new Reader(w.api.store, 2).hasMore()).toBe(false);
});

test("types follow what the words mean, whatever the model called them", async () => {
  const { upload, see } = await setup();
  const text = "Skills: Go. Speaks English. Member of the Weaving Working Group of the Loom Foundation. Studied at Example University.";
  w.answer = () => [
    fact({ relation: "knows", object: "Go", object_type: "language", value: null, started: null, quote: "Skills: Go" }), fact({ relation: "speaks", object: "English", object_type: "skill", value: null, started: null, quote: "Speaks English" }),
    fact({ relation: "member_of", object: "Weaving Working Group", object_type: "organization", value: null, started: null, quote: "Member of the Weaving Working Group" }),
    fact({ subject: "Weaving Working Group", subject_type: "group", relation: "part_of", object: "Loom Foundation", object_type: "organization", value: null, started: null, quote: "Weaving Working Group of the Loom Foundation" }),
    fact({ relation: "studied_at", object: "Example University", object_type: "organization", value: null, started: null, quote: "Studied at Example University" }),
  ];
  await upload(text);
  const k = await see();
  expect(Object.fromEntries(k.entities.filter((e) => !e.owner).map((e) => [e.name, e.type]))).toEqual({ Go: "programming_language", English: "language", "Weaving Working Group": "group", "Loom Foundation": "organization", "Example University": "school" });
  expect(k.facts).toHaveLength(5);
});

test("a removed entry is gone for everybody, stays gone after another reading, and can come back", async () => {
  const { b, upload, see, approve, share } = await setup();
  w.answer = () => [fact({}), skill("Go")];
  await upload(CV);
  await approve("public");
  await share();
  const call = await mcp();
  const id = (await see()).entities.find((e) => e.name === "Babbage & Co")!.id;
  expect((await b.go(`/api/knowledge/entities/${id}`, { method: "DELETE" })).status).toBe(200);
  expect(await call("search_facts", { query: "babbage" })).toEqual([]);
  w.answer = () => [fact({ value: "Lead", started: "2021-01", quote: "Analyst at Babbage & Co since 2019-03" })];
  await upload(CV, "again.txt");
  expect((await see()).facts.filter((f) => f.object === "Babbage & Co").map((f) => f.status)).toEqual(["rejected", "rejected"]);
  expect((await b.post(`/api/knowledge/entities/${id}/restore`)).status).toBe(200);
  expect(await call("search_facts", { query: "babbage" })).toMatchObject([{ detail: "Analyst" }]);
  const owner = (await see()).entities.find((e) => e.owner)!;
  expect(await (await b.go(`/api/knowledge/entities/${owner.id}`, { method: "DELETE" })).json()).toEqual({ error: "entity_owner" });
});

test("tidying up only suggests, keeps to related types, and joins what is the same", async () => {
  const { b, upload, see, approve } = await setup();
  w.answer = () => [skill("Go"), skill("C++", "cooking, C++"), fact({})];
  await upload(CV);
  await approve("public");
  // Older data can hold one language twice, once as each type.
  await w.db.query("UPDATE entities SET type = 'skill' WHERE name = 'Go'");
  await w.db.query("INSERT INTO entities (type, key, name, status, visibility) VALUES ('programming_language', 'go', 'Go', 'approved', 'invited')");
  await w.db.query("INSERT INTO facts (key, subject_id, relation, object_id, confidence, status, visibility) SELECT 'k', o.id, 'uses', g.id, 1, 'approved', 'public' FROM entities o, entities g WHERE o.is_owner AND g.name = 'Go' AND g.type = 'programming_language'");
  await w.db.query("INSERT INTO evidence SELECT f.id, s.id, 'q' FROM facts f, sources s WHERE f.key = 'k'");
  w.answer = () => [{ n: 1, type: "project" }, { n: 2, type: "school" }, { n: 3, type: "standard" }, "junk", { n: 99, type: "skill" }];
  const before = await see();
  const { changes } = await (await b.post("/api/knowledge/sort")).json();
  expect(await see()).toEqual(before);
  const go = changes.find((c: { name: string }) => c.name === "Go");
  expect(go).toMatchObject({ from: "skill", to: "programming_language" });
  expect(changes.some((c: { to: string }) => c.to === "project")).toBe(false);
  expect((await b.put("/api/knowledge/sort", { changes: [{ id: go.id, to: go.to }] })).status).toBe(200);
  const after = await see();
  expect(after.entities.filter((e) => e.name === "Go")).toMatchObject([{ type: "programming_language", visibility: "invited" }]);
  expect(after.facts.filter((f) => f.object === "Go").map((f) => f.relation).sort()).toEqual(["knows", "uses"]);
});

test("the person behind the work is known too, and only what was approved is told", async () => {
  const { b, upload, see, approve, share } = await setup();
  const text = "I love cycling and support Loom United. I run the page Woven Roads with a friend. I am from Exampletown. I want to learn the violin.";
  const about = (over: object) => fact({ value: null, object: null, object_type: null, started: null, ...over });
  let prompt = "";
  w.answer = (p: string) => { prompt = p; return [
    about({ relation: "interested_in", object: "cycling", object_type: "skill", quote: "I love cycling" }), about({ relation: "supports", object: "Loom United", object_type: "organization", quote: "support Loom United" }),
    about({ relation: "runs", object: "Woven Roads", object_type: "project", quote: "I run the page Woven Roads" }), about({ relation: "comes_from", value: "Exampletown", quote: "I am from Exampletown" }), about({ relation: "aims_for", value: "Learning the violin", quote: "I want to learn the violin" }),
  ]; };
  await upload(text);
  expect(prompt).toContain("- supports: person →");
  const k = await see();
  expect(k.proposals).toEqual([]);
  expect(k.facts).toHaveLength(5);
  await approve("public", (f) => f.relation !== "comes_from");
  await approve("invited", (f) => f.relation === "comes_from");
  await b.put(`/api/knowledge/entities/${k.entities.find((e) => e.owner)!.id}`, { visibility: "public" });
  await share();
  const profile = await (await mcp())("get_profile");
  expect(profile.personal.map((f: any) => [f.relation, f.object]).sort()).toEqual([["interested_in", "cycling"], ["runs", "Woven Roads"], ["supports", "Loom United"]]);
  expect(profile.about.map((f: any) => f.detail)).toEqual(["Learning the violin"]);
});

test("a student club, what it built and where it competed hang together", async () => {
  const { upload, see } = await setup();
  const text = "Member of the Sky Club at Example University until 2017. The club built the Heron drone. We entered the Open Skies Competition.";
  const about = (over: object) => fact({ value: null, started: null, ...over });
  w.answer = () => [
    about({ relation: "member_of", object: "Sky Club", object_type: "group", ended: "2017", quote: "Member of the Sky Club" }), about({ subject: "Sky Club", subject_type: "group", relation: "part_of", object: "Example University", object_type: "school", quote: "Sky Club at Example University" }),
    about({ relation: "built", object: "Heron", object_type: "project", quote: "built the Heron drone" }), about({ subject: "Heron", subject_type: "project", relation: "part_of", object: "Sky Club", object_type: "group", quote: "The club built the Heron drone" }),
    about({ relation: "took_part_in", object: "Open Skies Competition", object_type: "event", quote: "We entered the Open Skies Competition" }),
  ];
  await upload(text);
  const k = await see();
  expect(k.proposals).toEqual([]);
  expect(Object.fromEntries(k.entities.filter((e) => !e.owner).map((e) => [e.name, e.type]))).toEqual({ "Sky Club": "group", "Example University": "school", Heron: "project", "Open Skies Competition": "event" });
  expect(k.facts).toHaveLength(5);
});
