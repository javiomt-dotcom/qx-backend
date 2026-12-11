// Pruebas de docs/track.js (medición de uso): manda a la RPC, respeta el apagado y no repite pestañas.
const fs = require("fs"), vm = require("vm"), assert = require("assert");
function load(store = {}, nav = {}){
  const calls = [];
  const ctx = {window: {}, navigator: nav, JSON,
    localStorage: {getItem: k => store[k] ?? null, setItem: (k, v) => { store[k] = v; }, removeItem: k => { delete store[k]; }}};
  vm.runInNewContext(fs.readFileSync(__dirname + "/../docs/track.js", "utf8"), ctx);
  const sb = {rpc: (fn, args) => { calls.push([fn, args]); return Promise.resolve({error: null}); }};
  ctx.window.QXT.init(sb, "fundamental");
  return {T: ctx.window.QXT, calls};
}
let n = 0;
{ const {T, calls} = load(); T.track("company_open", {symbol: "NVDA"});
  assert.strictEqual(JSON.stringify(calls[0]), JSON.stringify(["qx_track", {p_app: "fundamental", p_event: "company_open", p_props: {symbol: "NVDA"}}])); n++; }
{ const {T, calls} = load({qx_no_analytics: "1"}); T.track("session_start"); assert.strictEqual(calls.length, 0); n++; }
{ const {T, calls} = load({}, {globalPrivacyControl: true}); T.track("session_start"); assert.strictEqual(calls.length, 0); n++; }
{ const {T, calls} = load({}, {doNotTrack: "1"}); T.track("session_start"); assert.strictEqual(calls.length, 0); n++; }
{ const {T, calls} = load(); T.change("tab_view", {tab: "buscar"}); T.change("tab_view", {tab: "buscar"}); T.change("tab_view", {tab: "fav"});
  assert.strictEqual(calls.length, 2); n++; }
{ const {T} = load(); T.init({rpc: () => { throw new Error("sin red"); }}, "app"); T.track("session_start"); n++; }   // nunca rompe la página
console.log(n + " pruebas de medición OK");
