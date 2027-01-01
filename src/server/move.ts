import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { gunzipSync, gzipSync } from "node:zlib";
import { exportData, importData } from "./backup.js";
import { openDb } from "./db.js";
import { loadEnv, readSecretFiles } from "./env.js";

/** `export FILE` and `import FILE`; `-` stands for standard output and input. */
const [what, file] = process.argv.slice(2);
if (!file || (what !== "export" && what !== "import")) {
  console.error("Usage: export FILE | import FILE   (- for standard output or input)");
  process.exit(2);
}
if (existsSync(".env")) process.loadEnvFile(".env");
try {
  readSecretFiles();
  const env = loadEnv();
  const db = await openDb(env.databaseUrl, env.dataDir);
  if (what === "export") {
    const data = gzipSync(await exportData(db, env.secret));
    if (file === "-") writeFileSync(1, data); else writeFileSync(file, data, { mode: 0o600, flag: "wx" });
    console.error("Exported. The file holds personal data in readable form, so delete it when you are done.");
  } else {
    const rows = await importData(db, env.secret, gunzipSync(readFileSync(file === "-" ? 0 : file)).toString("utf8"));
    console.error(`Imported ${rows} rows. Restart the server now.`);
  }
  await db.close();
} catch (e) {
  console.error((e as Error).message);
  process.exit(1);
}
