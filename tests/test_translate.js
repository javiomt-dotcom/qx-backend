// Pruebas de la traducción al español (supabase/functions/fundamentals/translate.ts) sin red ni llaves:
// usa la caché, traduce sólo lo que falta, una sola vez por texto, y si Claude falla deja el inglés.
// Uso: node tests/test_translate.js   (necesita el paquete "typescript", global o local)
const fs = require("fs"), path = require("path"), assert = require("assert");
let ts;
try { ts = require("typescript"); } catch (e) {
  try { ts = require(path.join(require("child_process").execSync("npm root -g").toString().trim(), "typescript")); }
  catch (e2) { console.log("sin typescript: se omiten las pruebas de traducción"); process.exit(0); }
}
const src = fs.readFileSync(path.join(__dirname, "../supabase/functions/fundamentals/translate.ts"), "utf8")
  .replace(/^import Anthropic from .*$/m, "const Anthropic = globalThis.__MockAnthropic;");
const js = ts.transpileModule(src, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } }).outputText;

let calls = [], fail = false;
globalThis.__MockAnthropic = class { constructor() { this.beta = { messages: { create: async (req) => {
  calls.push(req);
  if (fail) throw new Error("caída");
  const texts = JSON.parse(req.messages[0].content.split("\n").slice(1).join("\n"));
  return { content: [{ type: "text", text: JSON.stringify({ es: texts.map((t) => "ES " + t) }) }] };
} } }; } };
globalThis.Deno = { env: { get: (k) => (k === "ANTHROPIC_API_KEY" ? "sk-test" : undefined) } };
const m = { exports: {} };
new Function("module", "exports", "require", js)(m, m.exports, require);
const { toSpanish } = m.exports;

const db = new Map();
const sb = { from: () => ({
  select: () => ({ in: async (_c, keys) => ({ data: keys.filter((k) => db.has(k)).map((k) => ({ key: k, data: db.get(k) })) }) }),
  upsert: async (rows) => { for (const r of rows) db.set(r.key, r.data); return {}; },
}) };

(async () => {
  const out = await toSpanish(["Fed holds rates", "", "Oil jumps", "Fed holds rates"], sb);
  assert.deepStrictEqual(out, ["ES Fed holds rates", "", "ES Oil jumps", "ES Fed holds rates"]);
  assert.strictEqual(calls.length, 1, "una sola llamada, sin repetidos ni vacíos");
  assert.strictEqual(calls[0].model, "claude-haiku-5-5");
  console.log("ok traduce en una tanda");

  calls = [];
  const again = await toSpanish(["Oil jumps", "Gold slips"], sb);
  assert.deepStrictEqual(again, ["ES Oil jumps", "ES Gold slips"]);
  assert.deepStrictEqual(JSON.parse(calls[0].messages[0].content.split("\n")[1]), ["Gold slips"], "lo ya traducido sale de la caché");
  console.log("ok usa la caché");

  calls = []; fail = true;
  assert.deepStrictEqual(await toSpanish(["Stocks rally"], sb), ["Stocks rally"]);
  console.log("ok si Claude falla queda en inglés");
  console.log("\n3 pruebas de traducción OK");
})().catch((e) => { console.error(e); process.exit(1); });
