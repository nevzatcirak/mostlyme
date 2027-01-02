import { existsSync } from "node:fs";
import { parseArgs } from "node:util";
import { VERSION } from "../version.js";
import { Vault } from "../crypto.js";
import { openDb } from "../db.js";
import { loadEnv, readSecretFiles } from "../env.js";
import { openModel } from "../models.js";
import { Providers } from "../providers.js";
import { Store } from "../store.js";
import { GROUPS, QUESTIONS } from "./questions.js";
import { describe, evaluate } from "./run.js";

/** Asks the models this instance uses about two invented people. Nothing of the owner is read but the models and their keys. */
const { values } = parseArgs({ options: { times: { type: "string", default: "3" }, tokens: { type: "string", default: "3000000" }, group: { type: "string", multiple: true }, stopped: { type: "boolean", default: false }, help: { type: "boolean", default: false } } });
const times = Number(values.times), most = Number(values.tokens), groups = values.group ?? [...GROUPS];
if (values.help || !Number.isInteger(times) || times < 1 || times > 10 || !Number.isInteger(most) || most < 1000 || groups.some((g) => !(GROUPS as readonly string[]).includes(g))) {
  console.error(`Usage: eval [--times 3] [--tokens 3000000] [--group ${GROUPS.join("|")}]...`);
  process.exit(2);
}
if (existsSync(".env")) process.loadEnvFile(".env");
let code = 1;
/** What a database in memory and the questions need. */
const NEEDS_MB = 900;
try {
  // Beside a running assistant in one container, both could be stopped for using too much.
  if (process.availableMemory() < NEEDS_MB * 1e6) throw new Error(`This needs about ${NEEDS_MB} MB of free memory. Run it in a container of its own, as the README shows`);
  readSecretFiles();
  const env = loadEnv();
  // The built-in database belongs to one process. A second one would damage it.
  if (!env.databaseUrl && !values.stopped) throw new Error("This instance uses the built-in database. Stop MostlyMe first and add --stopped");
  const db = await openDb(env.databaseUrl, env.dataDir);
  try {
    const store = new Store(db, new Vault(env.secret));
    const models = await store.get("models"), { modelCallsPerTurn } = await store.get("limits");
    if (!models.main) throw new Error("Choose a main model in the dashboard first");
    const questions = QUESTIONS.filter((q) => groups.includes(q.group));
    console.error(`${questions.length} questions, ${times} times each, with at most ${most.toLocaleString("en")} tokens. This costs money with your provider and is not taken from the assistant's daily limit.`);
    const report = await evaluate({ models, open: openModel(new Providers(store, fetch)), times, most, questions, callsPerTurn: modelCallsPerTurn, tell: (done, of) => { if (done % 10 === 0 || done === of) console.error(`${done} of ${of}`); } });
    console.log(describe(report, VERSION, models, questions));
    code = report.passed ? 0 : 1;
  } finally { await db.close(); }
} catch (e) { console.error((e as Error).message); }
process.exit(code);
