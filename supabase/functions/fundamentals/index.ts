// Tablero fundamental QX (aparte del motor de trading). Junta datos de empresa para la página docs/fundamental/.
// Las llaves viven sólo aquí (secretos de Supabase): FINNHUB_KEY, ALPACA_KEY / ALPACA_SECRETO, ALPHAVANTAGE_KEY (opcional).
// Sólo contesta a correos aprobados o invitados anónimos (qx_allowed; invitados con topes diarios, qx_guest_take). verify_jwt va apagado porque la función revisa la sesión ella misma
// y así GET ?selftest=1 (sin datos de nadie, sólo si cada fuente responde) se puede revisar desde fuera.
//
// POST { action: "company", symbol }       -> perfil, métricas Finnhub, analistas, próximo reporte, estados EDGAR, precios 5 años
// POST { action: "history", symbols, years (1-11) } -> cierres ajustados alineados con SPY + perfil corto de cada símbolo + tasa libre de riesgo
// POST { action: "brief", symbols }        -> resumen ligero por símbolo (favoritos)
// POST { action: "quotes", symbols }       -> último precio y cierre previo
// POST { action: "search", q }             -> búsqueda de símbolo por nombre (Finnhub)
// POST { action: "news", symbols }        -> titulares importantes del mercado y de hasta 12 empresas (Finnhub), en español
//                                            (headline_en / summary_en guardan el original; tono y temas se calculan en inglés)
// POST { action: "translate", texts }     -> sólo con la llave service role (rutina diaria de GitHub): titulares al español
// POST { action: "copilot", symbol, name, question, metrics } -> explicación en español con RAG sobre el último 10-K (Claude, ANTHROPIC_API_KEY)
// Caché en la tabla fa_cache (sólo service role).
import { createClient } from "jsr:@supabase/supabase-js@2";
import { copilot, ragProbe } from "./copilot.ts";
import * as TR from "./translate.ts";
const toSpanish = TR.toSpanish;

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
};
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
const SYM = /^[A-Z][A-Z0-9.\-]{0,9}$/;
const UA = { "User-Agent": Deno.env.get("SEC_USER_AGENT") ?? "QX Research research@qx-backend.dev", "Accept-Encoding": "gzip, deflate" };
const H = 3600_000, DAY = 24 * H;

const sbAdmin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false },
});
const FH = Deno.env.get("FINNHUB_KEY") ?? "";
const AK = Deno.env.get("ALPACA_KEY") ?? Deno.env.get("ALPACA_KEY_ID") ?? "";
const AS = Deno.env.get("ALPACA_SECRETO") ?? Deno.env.get("ALPACA_SECRET_KEY") ?? "";
const AV = Deno.env.get("ALPHAVANTAGE_KEY") ?? "";
const APCA = { "APCA-API-KEY-ID": AK, "APCA-API-SECRET-KEY": AS };

// ---------- caché ----------
const mem = new Map<string, { t: number; d: unknown }>();
// onStale: si la fuente falla y se usa lo guardado, avisa con la fecha de ese dato (la página lo muestra)
type Stale = (key: string, at: string) => void;
async function cached<T>(key: string, ttl: number, fn: () => Promise<T>, onStale?: Stale): Promise<T> {
  const m = mem.get(key);
  if (m && Date.now() - m.t < ttl) return m.d as T;
  const { data } = await sbAdmin.from("fa_cache").select("data,fetched_at").eq("key", key).maybeSingle();
  if (data && Date.now() - Date.parse(data.fetched_at) < ttl) {
    mem.set(key, { t: Date.parse(data.fetched_at), d: data.data });
    return data.data as T;
  }
  try {
    const d = await fn();
    if (d != null) {
      mem.set(key, { t: Date.now(), d });
      if (mem.size > 300) mem.clear();
      await sbAdmin.from("fa_cache").upsert({ key, data: d, fetched_at: new Date().toISOString() });
    }
    return d;
  } catch (e) {
    if (data) { onStale?.(key, data.fetched_at); return data.data as T; }   // si la fuente falla, mejor lo viejo que nada (avisando)
    throw e;
  }
}

// ---------- Finnhub (60 por minuto gratis) ----------
let fhBlocked = 0;
async function fh(path: string) {
  if (!FH) throw new Error("falta FINNHUB_KEY");
  if (Date.now() < fhBlocked) throw new Error("finnhub_429");
  const sep = path.includes("?") ? "&" : "?";
  const r = await fetch(`https://finnhub.io/api/v1/${path}${sep}token=${FH}`, { signal: AbortSignal.timeout(8000) });
  if (r.status === 429) { fhBlocked = Date.now() + 20_000; throw new Error("finnhub_429"); }
  if (!r.ok) throw new Error(`finnhub_${r.status}`);
  return r.json();
}
const profile = (s: string) => cached(`fh:profile:${s}`, 7 * DAY, async () => {
  const p = await fh(`stock/profile2?symbol=${encodeURIComponent(s)}`);
  return p && p.ticker ? p : { ticker: s, empty: true };
});

// ---------- Alpaca: precios diarios ajustados ----------
async function alpacaBars(symbols: string[], startISO: string) {
  if (!AK || !AS) throw new Error("faltan llaves de Alpaca");
  const out: Record<string, { t: string; c: number }[]> = {};
  const end = new Date(Date.now() - 20 * 60_000).toISOString();
  for (const feed of ["sip", "iex"]) {
    let token = "", ok = true;
    for (let i = 0; i < 30; i++) {
      const u = `https://data.alpaca.markets/v2/stocks/bars?timeframe=1Day&adjustment=all&feed=${feed}&start=${startISO}` +
        `&end=${end}&limit=10000&symbols=${encodeURIComponent(symbols.join(","))}${token ? `&page_token=${token}` : ""}`;
      const r = await fetch(u, { headers: APCA, signal: AbortSignal.timeout(15000) });
      if (!r.ok) { ok = false; break; }
      const js = await r.json();
      for (const [s, bars] of Object.entries<any>(js.bars ?? {}))
        for (const b of bars as any[]) (out[s] ??= []).push({ t: String(b.t).slice(0, 10), c: b.c });
      token = js.next_page_token;
      if (!token) break;
    }
    if (ok) return out;
    for (const k of Object.keys(out)) delete out[k];
  }
  throw new Error("alpaca_bars");
}
const nyToday = () => new Date().toLocaleDateString("en-CA", { timeZone: "America/New_York" });
async function closes(sym: string, years: number, onStale?: Stale) {
  // un registro por símbolo y día desde dic-2015 (lo más viejo que da Alpaca): sirve para todo
  // (empresa usa 5 años, portafolio 3, simulación del perfil hasta 11)
  const all = await cached(`bars2:${sym}:${nyToday()}`, 12 * H, async () => {
    const start = "2015-12-01";
    const b = (await alpacaBars([sym], start))[sym] ?? [];
    return { t: b.map((x) => x.t), c: b.map((x) => x.c) };
  }, onStale);
  const from = new Date(Date.now() - years * 365.25 * DAY).toISOString().slice(0, 10);
  const i = all.t.findIndex((d: string) => d >= from);
  return i < 0 ? { t: [], c: [] } : { t: all.t.slice(i), c: all.c.slice(i) };
}

async function snapshots(symbols: string[]) {
  const q: Record<string, { last: number; prev: number; chg: number | null; day: string | null }> = {};
  if (!symbols.length || !AK) return q;
  const r = await fetch(`https://data.alpaca.markets/v2/stocks/snapshots?feed=iex&symbols=${encodeURIComponent(symbols.join(","))}`,
                        { headers: APCA, signal: AbortSignal.timeout(8000) });
  if (!r.ok) return q;
  for (const [s, v] of Object.entries<any>(await r.json())) {
    const last = v?.latestTrade?.p ?? v?.dailyBar?.c, prev = v?.prevDailyBar?.c;
    q[s] = { last, prev, chg: last && prev ? last / prev - 1 : null, day: v?.dailyBar?.t?.slice(0, 10) ?? null };
  }
  // Finnhub como respaldo/actualización (cotización consolidada, no sólo IEX)
  if (FH) await Promise.all(symbols.slice(0, 15).map(async (s) => {
    try {
      const f = await fh(`quote?symbol=${encodeURIComponent(s)}`);
      if (f && f.c > 0) q[s] = { last: f.c, prev: f.pc, chg: f.pc ? f.c / f.pc - 1 : null, day: q[s]?.day ?? null };
    } catch { /* se queda Alpaca */ }
  }));
  return q;
}

// ---------- tasa libre de riesgo: FRED (CSV público, sin llave; respaldo Alpha Vantage), 1 vez al día ----------
async function fred() {
  const from = new Date(Date.now() - 30 * DAY).toISOString().slice(0, 10);
  const last = async (id: string) => {
    const r = await fetch(`https://fred.stlouisfed.org/graph/fredgraph.csv?id=${id}&cosd=${from}`, { signal: AbortSignal.timeout(8000) });
    if (!r.ok) return null;
    const rows = (await r.text()).trim().split(/\r?\n/).slice(1).map((l) => l.split(",")).filter((x) => x[1] && isFinite(Number(x[1])) && x[1] !== "");
    const x = rows[rows.length - 1];
    return x ? { v: Number(x[1]) / 100, d: x[0] } : null;
  };
  // Series mensuales desde 2015 ({"AAAA-MM": valor}): T-bill 3 meses (TB3MS, para el Sharpe con la tasa de cada mes)
  // y pesos por dólar (EXMXUS, para la ganancia en pesos de cada compra). Si fallan, la página usa la tasa de hoy.
  const monthly = async (id: string, scale: number) => {
    try {
      const r = await fetch(`https://fred.stlouisfed.org/graph/fredgraph.csv?id=${id}&cosd=2015-01-01`, { signal: AbortSignal.timeout(8000) });
      if (!r.ok) return null;
      const out: Record<string, number> = {};
      for (const l of (await r.text()).trim().split(/\r?\n/).slice(1)) {
        const [d, v] = l.split(",");
        if (d && v && v !== "." && isFinite(Number(v))) out[d.slice(0, 7)] = Number(v) * scale;
      }
      return Object.keys(out).length ? out : null;
    } catch { return null; }
  };
  const [t3, t10, mx, tb3, mxn] = await Promise.all([last("DGS3MO"), last("DGS10"), last("DEXMXUS"), monthly("TB3MS", 0.01), monthly("EXMXUS", 1)]);
  // DEXMXUS viene en pesos por dólar; last() lo divide entre 100 como a las tasas, así que se regresa
  return t3 ? { t3m: t3.v, t10y: t10?.v ?? null, date: t3.d, usdmxn: mx ? mx.v * 100 : null, usdmxnDate: mx?.d ?? null, src: "FRED (Tesoro EE. UU.)",
                monthly: { tb3, mxn } } : null;
}
async function riskFree() {
  try {
    return await cached(`rf3:${nyToday()}`, DAY, async () => {
      try { const t = await fred(); if (t) return t; } catch { /* sigue Alpha Vantage */ }
      if (!AV) return null;
      const get = async (m: string) => {
        const r = await fetch(`https://www.alphavantage.co/query?function=TREASURY_YIELD&interval=daily&maturity=${m}&apikey=${AV}`);
        const js = await r.json();
        const v = (js.data ?? []).find((x: any) => x.value && x.value !== ".");
        return v ? { v: Number(v.value) / 100, d: v.date } : null;
      };
      const [t3, t10] = [await get("3month"), await get("10year")];
      return t3 || t10 ? { t3m: t3?.v ?? null, t10y: t10?.v ?? null, date: t3?.d ?? t10?.d, src: "Alpha Vantage" } : null;
    }) ?? { t3m: null, t10y: null, date: null };
  } catch { return { t3m: null, t10y: null, date: null }; }
}

// ---------- SEC EDGAR ----------
const CONCEPTS: Record<string, string[]> = {
  rev: ["Revenues", "RevenueFromContractWithCustomerExcludingAssessedTax", "SalesRevenueNet",
        "RevenueFromContractWithCustomerIncludingAssessedTax", "SalesRevenueGoodsNet"],
  gp: ["GrossProfit"],
  cogs: ["CostOfRevenue", "CostOfGoodsAndServicesSold", "CostOfGoodsSold"],
  ebit: ["OperatingIncomeLoss"],
  ni: ["NetIncomeLoss", "ProfitLoss", "NetIncomeLossAvailableToCommonStockholdersBasic"],
  int: ["InterestExpense", "InterestExpenseNonoperating", "InterestExpenseDebt", "InterestPaidNet"],
  tax: ["IncomeTaxExpenseBenefit"],
  pretax: ["IncomeLossFromContinuingOperationsBeforeIncomeTaxesExtraordinaryItemsNoncontrollingInterest",
           "IncomeLossFromContinuingOperationsBeforeIncomeTaxesMinorityInterestAndIncomeLossFromEquityMethodInvestments"],
  da: ["DepreciationDepletionAndAmortization", "DepreciationAndAmortization", "DepreciationAmortizationAndAccretionNet", "Depreciation"],
  ocf: ["NetCashProvidedByUsedInOperatingActivities", "NetCashProvidedByUsedInOperatingActivitiesContinuingOperations"],
  capex: ["PaymentsToAcquirePropertyPlantAndEquipment", "PaymentsToAcquireProductiveAssets"],
  div: ["PaymentsOfDividends", "PaymentsOfDividendsCommonStock"],
  buyback: ["PaymentsForRepurchaseOfCommonStock"],
  // pagos a empleados en acciones: gasto real que el flujo operativo suma de vuelta; el DCF lo resta
  sbc: ["ShareBasedCompensation", "AllocatedShareBasedCompensationExpense"],
  sh: ["WeightedAverageNumberOfDilutedSharesOutstanding"],
  // saldos (instantes)
  assets: ["Assets"],
  liab: ["Liabilities"],
  ca: ["AssetsCurrent"],
  cl: ["LiabilitiesCurrent"],
  eq: ["StockholdersEquity", "StockholdersEquityIncludingPortionAttributableToNoncontrollingInterest"],
  re: ["RetainedEarningsAccumulatedDeficit"],
  cash: ["CashAndCashEquivalentsAtCarryingValue", "CashCashEquivalentsRestrictedCashAndRestrictedCashEquivalents", "Cash"],
  sti: ["ShortTermInvestments", "MarketableSecuritiesCurrent", "AvailableForSaleSecuritiesDebtSecuritiesCurrent"],
  ltd: ["LongTermDebtNoncurrent", "LongTermDebt", "LongTermDebtAndCapitalLeaseObligations"],
  std: ["LongTermDebtCurrent", "DebtCurrent", "ShortTermBorrowings", "CommercialPaper"],
};
const INSTANT = new Set(["assets", "liab", "ca", "cl", "eq", "re", "cash", "sti", "ltd", "std"]);

function annualSeries(facts: any, key: string) {
  const gaap = facts?.facts?.["us-gaap"] ?? {};
  // el concepto con el año fiscal más reciente gana (las empresas cambian de etiqueta con los años);
  // los años que le faltan se llenan con las otras etiquetas, para no perder historia (ej. INOD: ventas sólo 3 años)
  let best: Record<string, { v: number; f: string }> = {}, bestFy = "";
  const others: Record<string, { v: number; f: string }>[] = [];
  for (const concept of CONCEPTS[key]) {
    const units = gaap[concept]?.units;
    if (!units) continue;
    const vals = units.USD ?? units.shares ?? Object.values(units)[0] ?? [];
    const out: Record<string, { v: number; f: string }> = {};
    for (const x of vals as any[]) {
      if (!String(x.form ?? "").startsWith("10-K") || !x.end || !x.filed) continue;
      const end = Date.parse(x.end);
      if (!INSTANT.has(key)) {
        if (!x.start) continue;
        const days = (end - Date.parse(x.start)) / DAY;
        if (days < 340 || days > 390) continue;
      }
      const fy = String(new Date(end - 180 * DAY).getUTCFullYear());
      if (!out[fy] || x.filed > out[fy].f) out[fy] = { v: Number(x.val), f: x.filed };
    }
    const fys = Object.keys(out).sort();
    if (!fys.length) continue;
    if (fys[fys.length - 1] > bestFy) { if (bestFy) others.push(best); best = out; bestFy = fys[fys.length - 1]; }
    else others.push(out);
  }
  for (const o of others) for (const [fy, x] of Object.entries(o)) if (!best[fy] && fy < bestFy) best[fy] = x;
  const res: Record<string, number> = {};
  for (const fy of Object.keys(best).sort().slice(-11)) res[fy] = best[fy].v;
  return res;
}

// Últimos 12 meses (TTM) con los 10-Q: último año fiscal + lo que va del año actual − mismo periodo del año anterior.
// Importa en empresas que crecen rápido: el último 10-K puede tener casi un año de atraso.
const FLOW_TTM = ["rev", "ocf", "capex", "ni", "sbc", "ebit", "da"], INST_TTM = ["cash", "sti", "ltd", "std", "eq"];
function ttmFlow(facts: any, key: string) {
  const gaap = facts?.facts?.["us-gaap"] ?? {};
  const dur = (x: any) => (Date.parse(x.end) - Date.parse(x.start)) / DAY;
  let best: { v: number; end: string; fyEnd: string } | null = null;
  for (const concept of CONCEPTS[key]) {
    const units = gaap[concept]?.units;
    if (!units) continue;
    const vals = ((units.USD ?? Object.values(units)[0] ?? []) as any[]).filter((x) => x.start && x.end && isFinite(Number(x.val)));
    const fy = vals.filter((x) => String(x.form ?? "").startsWith("10-K") && dur(x) > 340 && dur(x) < 390).sort((a, b) => (a.end < b.end ? -1 : 1));
    const A = fy[fy.length - 1];
    if (!A) continue;
    const ytd = vals.filter((x) => x.end > A.end && Math.abs(Date.parse(x.start) - Date.parse(A.end)) <= 7 * DAY && dur(x) > 80 && dur(x) < 300)
      .sort((a, b) => (a.end < b.end ? -1 : 1));
    const Y = ytd[ytd.length - 1];
    let v = Number(A.val), end = A.end;
    if (Y) {
      const d = dur(Y);
      const P = vals.find((x) => Math.abs(Date.parse(x.start) - Date.parse(A.start)) <= 7 * DAY && Math.abs(dur(x) - d) <= 10);
      if (P) { v = Number(A.val) + Number(Y.val) - Number(P.val); end = Y.end; }
    }
    if (!best || end > best.end) best = { v, end, fyEnd: A.end };
  }
  return best;
}
function lastInstant(facts: any, key: string) {
  const gaap = facts?.facts?.["us-gaap"] ?? {};
  let best: { v: number; end: string } | null = null;
  for (const concept of CONCEPTS[key]) {
    const vals = ((gaap[concept]?.units?.USD ?? []) as any[]).filter((x) => x.end && /^10-[KQ]/.test(String(x.form ?? "")));
    for (const x of vals) if (!best || x.end > best.end) best = { v: Number(x.val), end: x.end };
  }
  return best;
}
function ttmOf(facts: any) {
  const out: Record<string, any> = {};
  for (const k of FLOW_TTM) { const t = ttmFlow(facts, k); if (t) out[k] = t; }
  for (const k of INST_TTM) { const t = lastInstant(facts, k); if (t) out[k] = t; }
  return out.rev ? { ...out, end: out.rev.end } : null;
}

// Fecha de cierre de cada año fiscal (misma etiqueta de año que annualSeries): sirve para tomar el precio
// de ese día en los múltiplos históricos (NVDA cierra en enero, AAPL en septiembre).
function fiscalEnds(facts: any) {
  const gaap = facts?.facts?.["us-gaap"] ?? {};
  const out: Record<string, { e: string; f: string }> = {};
  for (const concept of [...CONCEPTS.ni, ...CONCEPTS.rev]) {
    for (const x of (gaap[concept]?.units?.USD ?? []) as any[]) {
      if (!String(x.form ?? "").startsWith("10-K") || !x.start || !x.end || !x.filed) continue;
      const days = (Date.parse(x.end) - Date.parse(x.start)) / DAY;
      if (days < 340 || days > 390) continue;
      const fy = String(new Date(Date.parse(x.end) - 180 * DAY).getUTCFullYear());
      if (!out[fy] || x.filed > out[fy].f) out[fy] = { e: x.end, f: x.filed };
    }
  }
  return Object.fromEntries(Object.keys(out).sort().slice(-12).map((fy) => [fy, out[fy].e]));
}

const cikMap = () => cached("sec:tickers", 7 * DAY, async () => {
  const r = await fetch("https://www.sec.gov/files/company_tickers.json", { headers: UA });
  if (!r.ok) throw new Error(`sec_tickers_${r.status}`);
  const js = await r.json();
  const m: Record<string, number> = {};
  for (const v of Object.values<any>(js)) m[String(v.ticker).toUpperCase()] = v.cik_str;
  return m;
});

async function secDirect(sym: string) {
  const m = await cikMap();
  const cik = m[sym] ?? m[sym.replace(".", "-")];
  if (!cik) return { none: true };
  const r = await fetch(`https://data.sec.gov/api/xbrl/companyfacts/CIK${String(cik).padStart(10, "0")}.json`, { headers: UA });
  if (r.status === 404) return { none: true, cik };
  if (!r.ok) throw new Error(`sec_facts_${r.status}`);
  const facts = await r.json();
  const series: Record<string, Record<string, number>> = {};
  for (const k of Object.keys(CONCEPTS)) series[k] = annualSeries(facts, k);
  const cover = (facts?.facts?.dei?.EntityCommonStockSharesOutstanding?.units?.shares ?? [])
    .filter((x: any) => x.end && x.filed).sort((a: any, b: any) => (a.filed < b.filed ? -1 : 1));
  const last = cover[cover.length - 1];
  return { cik, name: facts.entityName, series, ttm: ttmOf(facts), fyEnds: fiscalEnds(facts),
           sharesOut: last ? { v: Number(last.val), d: last.end } : null, src: "SEC EDGAR" };
}

// Respaldo: Finnhub "financials as reported" (los mismos 10-K de la SEC, ya en XBRL)
async function secViaFinnhub(sym: string) {
  const js = await fh(`stock/financials-reported?symbol=${encodeURIComponent(sym)}&freq=annual`);
  const data = (js?.data ?? []).filter((d: any) => String(d.form ?? "").startsWith("10-K"));
  if (!data.length) return { none: true };
  const series: Record<string, Record<string, number>> = {};
  for (const k of Object.keys(CONCEPTS)) series[k] = {};
  let sharesOut: { v: number; d: string } | null = null;
  const fyEnds: Record<string, string> = {};
  for (const d of data) {
    const fy = String(d.year);
    if (d.endDate && !fyEnds[fy]) fyEnds[fy] = String(d.endDate).slice(0, 10);
    const items: Record<string, number> = {};
    for (const part of ["bs", "ic", "cf"]) for (const it of d.report?.[part] ?? []) {
      const c = String(it.concept ?? "").replace(/^us-gaap[_:]/, "").replace(/^dei[_:]/, "");
      if (typeof it.value === "number" && !(c in items)) items[c] = it.value;
    }
    for (const [k, list] of Object.entries(CONCEPTS)) {
      const c = list.find((x) => x in items);
      if (c != null && series[k][fy] == null) series[k][fy] = items[c];
    }
    if (!sharesOut && items.EntityCommonStockSharesOutstanding) sharesOut = { v: items.EntityCommonStockSharesOutstanding, d: d.endDate?.slice(0, 10) };
  }
  for (const k of Object.keys(series)) {
    const keep: Record<string, number> = {};
    for (const fy of Object.keys(series[k]).sort().slice(-11)) keep[fy] = series[k][fy];
    series[k] = keep;
  }
  return { cik: js?.cik ?? null, name: null, series, sharesOut, fyEnds, src: "SEC vía Finnhub" };
}

async function edgar(sym: string, onStale?: Stale) {
  return await cached(`sec4:facts:${sym}`, 3 * DAY, async () => {
    try {
      const d: any = await secDirect(sym);
      if (!d.none) return d;
    } catch { /* la SEC a veces bloquea servidores en la nube: usa Finnhub */ }
    return await secViaFinnhub(sym);
  }, onStale);
}

// ---------- acciones ----------
async function company(sym: string) {
  const errors: string[] = [];
  const safe = async <T>(name: string, p: Promise<T>): Promise<T | null> => {
    try { return await p; } catch (e) { errors.push(`${name}: ${(e as Error).message}`); return null; }
  };
  const stale: { what: string; at: string }[] = [];
  const st = (what: string): Stale => (_k, at) => stale.push({ what, at });
  const today = nyToday();
  const to = new Date(Date.now() + 120 * DAY).toISOString().slice(0, 10);
  const [prof, metric, rec, earn, sec, px, spy, q, rf] = await Promise.all([
    safe("perfil", profile(sym)),
    safe("métricas", cached(`fh:metric:${sym}`, 12 * H, async () => {
      const m = await fh(`stock/metric?symbol=${encodeURIComponent(sym)}&metric=all`);
      return m?.metric ?? {};
    }, st("métricas Finnhub"))),
    safe("analistas", cached(`fh:rec:${sym}`, DAY, () => fh(`stock/recommendation?symbol=${encodeURIComponent(sym)}`))),
    safe("reportes", cached(`fh:earn:${sym}:${today}`, DAY, async () =>
      (await fh(`calendar/earnings?from=${today}&to=${to}&symbol=${encodeURIComponent(sym)}`))?.earningsCalendar ?? [])),
    safe("EDGAR", edgar(sym, st("estados SEC"))),
    safe("precios", closes(sym, 5, st("precios"))),
    safe("precios SPY", closes("SPY", 5, st("precios SPY"))),
    safe("cotización", snapshots([sym])),
    riskFree(),
  ]);
  return {
    symbol: sym, profile: prof, metric, recommendation: Array.isArray(rec) ? rec.slice(0, 4) : [],
    earnings: earn ?? [], sec, prices: px, spy, quote: q?.[sym] ?? null, rf, errors, stale, at: new Date().toISOString(),
  };
}

async function history(symbols: string[], years: number) {
  const errors: string[] = [];
  const stale: { what: string; at: string }[] = [];
  const all = [...new Set(["SPY", ...symbols])];
  const series: Record<string, { t: string[]; c: number[] }> = {};
  const profiles: Record<string, unknown> = {};
  await Promise.all(all.map(async (s) => {
    try { series[s] = await closes(s, years, (_k, at) => stale.push({ what: `precios ${s}`, at })); } catch (e) { errors.push(`${s}: ${(e as Error).message}`); }
  }));
  for (const s of symbols) {   // de uno en uno: cuida el límite de Finnhub
    try {
      const p: any = await profile(s);
      profiles[s] = { name: p.name ?? null, sector: p.finnhubIndustry ?? null, country: p.country ?? null,
                      mcap: p.marketCapitalization ?? null, logo: p.logo ?? null, etf: !!p.empty };
    } catch (e) { profiles[s] = { etf: null }; errors.push(`perfil ${s}: ${(e as Error).message}`); }
  }
  const [quotes, rf] = await Promise.all([snapshots(symbols), riskFree()]);
  return { series, profiles, quotes, rf, errors, stale, at: new Date().toISOString() };
}

// Resumen ligero para la lista de favoritos: perfil, métricas clave, estados (para el DCF rápido) y precio
const BRIEF_KEYS = ["beta", "peTTM", "forwardPE", "pb", "psTTM", "evEbitdaTTM", "pfcfShareTTM", "dividendYieldIndicatedAnnual",
  "52WeekHigh", "52WeekLow", "52WeekPriceReturnDaily", "roeTTM", "netProfitMarginTTM", "revenueGrowthTTMYoy", "marketCapitalization"];
async function brief(symbols: string[]) {
  const errors: string[] = [];
  const out: Record<string, unknown> = {};
  for (const s of symbols) {   // de uno en uno: cuida el límite de Finnhub
    const row: any = {};
    try {
      const p: any = await profile(s);
      row.profile = { name: p.name ?? null, sector: p.finnhubIndustry ?? null, logo: p.logo ?? null, etf: !!p.empty };
      const m: any = await cached(`fh:metric:${s}`, 12 * H, async () => (await fh(`stock/metric?symbol=${encodeURIComponent(s)}&metric=all`))?.metric ?? {});
      row.metric = Object.fromEntries(BRIEF_KEYS.map((k) => [k, m?.[k] ?? null]));
      if (!p.empty) {
        try { const e: any = await edgar(s); if (e && !e.none) row.sec = { series: e.series, ttm: e.ttm ?? null, sharesOut: e.sharesOut, fyEnds: e.fyEnds ?? null }; } catch { /* sin DCF */ }
      }
    } catch (e) { errors.push(`${s}: ${(e as Error).message}`); }
    out[s] = row;
  }
  const quotes = await snapshots(symbols);
  return { items: out, quotes, errors, at: new Date().toISOString() };
}

async function selftest() {
  return await cached("selftest:v9", 10 * 60_000, async () => {
    const r: Record<string, string> = {};
    const t = async (n: string, f: () => Promise<string>) => {
      try { r[n] = await f(); } catch (e) { r[n] = "error: " + (e as Error).message; }
    };
    await t("finnhub", async () => {
      const m = await fh("stock/metric?symbol=AAPL&metric=all");
      return `ok (${Object.keys(m?.metric ?? {}).length} métricas)`;
    });
    await t("finnhub_keys", async () => Object.keys((await fh("stock/metric?symbol=MSFT&metric=all"))?.metric ?? {}).sort().join(","));
    await t("edgar", async () => {
      const e: any = await edgar("AAPL");
      return e?.series ? `ok ${e.src} (ventas ${Object.keys(e.series.rev ?? {}).join(" ")}; flujo ${Object.keys(e.series.ocf ?? {}).length} años; acciones ${JSON.stringify(e.sharesOut)})` : "sin datos";
    });
    await t("ttm_nvda", async () => { const e: any = await edgar("NVDA"); return JSON.stringify({ ttm: e?.ttm ?? null, fyEnds: e?.fyEnds ?? null }); });
    await t("alpaca", async () => { const c = await closes("SPY", 11); return `ok (${c.t.length} días, de ${c.t[0]} a ${c.t[c.t.length - 1]})`; });
    await t("rf", async () => JSON.stringify(await riskFree()));
    await t("copilot", async () => Deno.env.get("ANTHROPIC_API_KEY") ? "llave configurada" : "falta ANTHROPIC_API_KEY");
    await t("sec10k_nvda", () => ragProbe("NVDA", { cached, cikMap, ua: UA }));
    // texto con la hora para que no salga de la caché y de verdad llame a Claude
    await t("translate", async () => { const x = (await toSpanish([`Stocks rise as investors await data (check ${new Date().toISOString().slice(0, 16)})`], sbAdmin))[0]; return TR.lastError ? `error: ${TR.lastError}` : x; });
    await t("news", async () => { const n = await news(["AAPL"]); return `ok (${n.market.length} titulares del mercado, ${(n.companies.AAPL ?? []).length} de AAPL${n.errors.length ? "; " + n.errors.join("; ") : ""})`; });
    return r;
  });
}

// ---------- Noticias importantes (Finnhub: generales del mercado y por empresa) ----------
// Importancia con reglas fijas y visibles: palabras clave por tema + fuente grande + qué tan reciente es.
const NEWS_RULES: [string, number, RegExp][] = [
  ["Fed y tasas", 3, /\b(fed|fomc|powell|rate (cut|hike)s?|interest rates?|treasury yields?|bond yields?)\b/i],
  ["Inflación y empleo", 3, /\b(inflation|cpi|pce|payrolls?|jobs report|unemployment|jobless|gdp|recession)\b/i],
  ["Resultados", 3, /\b(earnings|quarterly results|revenue (beat|miss)|guidance|outlook|eps)\b/i],
  ["Fusiones", 3, /\b(merger|acquir\w*|acquisition|takeover|buyout|deal to buy)\b/i],
  ["Riesgo legal", 3, /\b(bankrupt\w*|chapter 11|lawsuit|sued|probe|investigation|sec charges|antitrust|fraud|recall)\b/i],
  ["Analistas", 2, /\b(upgrade[sd]?|downgrade[sd]?|price target|initiat\w+ coverage)\b/i],
  ["Comercio y aranceles", 2, /\b(tariffs?|trade war|export (ban|controls?)|sanctions?)\b/i],
  ["Dividendos y recompras", 1, /\b(dividend|buyback|repurchase|stock split)\b/i],
];
const BIG_SRC = /reuters|bloomberg|wsj|wall street journal|cnbc|marketwatch|financial times|barron|associated press|ap news|yahoo/i;
function scoreNews(x: any, nowS: number) {
  const txt = `${x.headline ?? ""} ${x.summary ?? ""}`;
  const tags: string[] = []; let pts = 0;
  for (const [tag, w, re] of NEWS_RULES) if (re.test(txt)) { tags.push(tag); pts += w; }
  if (BIG_SRC.test(String(x.source ?? ""))) pts += 1;
  const ageH = (nowS - Number(x.datetime || 0)) / 3600;
  if (ageH < 12) pts += 1;
  return { id: x.id, t: Number(x.datetime || 0), headline: String(x.headline ?? "").slice(0, 300), summary: String(x.summary ?? "").slice(0, 400),
           source: String(x.source ?? ""), url: /^https?:\/\//.test(String(x.url ?? "")) ? String(x.url) : null, related: String(x.related ?? ""), tags, pts };
}
async function news(syms: string[]) {
  const nowS = Date.now() / 1000;
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  const out: any = { market: [], companies: {}, at: new Date().toISOString(), errors: [] as string[] };
  try {
    const g = await cached("fh:news:general", 20 * 60 * 1000, () => fh("news?category=general"));
    const seen = new Set<string>();
    out.market = (Array.isArray(g) ? g : []).filter((x: any) => nowS - Number(x.datetime || 0) < 3 * 86400)
      .map((x: any) => scoreNews(x, nowS))
      .filter((x: any) => { const k = x.headline.toLowerCase().slice(0, 60); if (!x.headline || seen.has(k)) return false; seen.add(k); return true; })
      .sort((a: any, b: any) => b.pts - a.pts || b.t - a.t).slice(0, 25);
  } catch (e) { out.errors.push(`mercado: ${(e as Error).message}`); }
  const to = new Date(), from = new Date(Date.now() - 7 * 86400e3);
  for (const s of syms) {
    try {
      const r = await cached(`fh:cnews:${s}:${iso(to)}`, 60 * 60 * 1000, () => fh(`company-news?symbol=${encodeURIComponent(s)}&from=${iso(from)}&to=${iso(to)}`));
      out.companies[s] = (Array.isArray(r) ? r : []).map((x: any) => scoreNews(x, nowS))
        .sort((a: any, b: any) => b.pts - a.pts || b.t - a.t).slice(0, 4);
    } catch (e) { out.errors.push(`${s}: ${(e as Error).message}`); }
  }
  // al español: titular y resumen de todo lo que se va a mostrar, en una sola tanda (y con caché por texto)
  const items: any[] = [...out.market, ...Object.values(out.companies).flat()];
  try {
    const es = await toSpanish(items.flatMap((x) => [x.headline, x.summary]), sbAdmin);
    items.forEach((x, i) => {
      const [h, sm] = [es[2 * i], es[2 * i + 1]];
      if (h !== x.headline) { x.headline_en = x.headline; x.headline = h; }
      if (sm !== x.summary) { x.summary_en = x.summary; x.summary = sm; }
    });
  } catch (e) { out.errors.push(`traducción: ${(e as Error).message}`); }
  return out;
}

// [por invitado al día, todos los invitados juntos al día]; el copiloto gasta créditos de Claude
const GUEST_LIMITS: Record<string, [number, number?]> = {
  company: [40], history: [30], brief: [60], search: [100], news: [40], copilot: [3, 30],
};

// ¿la petición trae la llave service role? (la vieja JWT o una nueva sb_secret_)
async function isService(auth: string, apikey: string) {
  const tok = auth.replace(/^Bearer\s+/i, "").trim() || apikey.trim();
  if (!tok) return false;
  const svc = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  if (svc && tok === svc) return true;
  // la variable del servidor puede traer la llave nueva y la rutina la vieja (o al revés): se prueba la que llega
  let jwtRole = "";
  try { jwtRole = JSON.parse(atob(tok.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))).role ?? ""; } catch { /* no es JWT */ }
  if (!tok.startsWith("sb_secret_") && jwtRole !== "service_role") return false;
  try {   // sólo vale si Supabase la acepta (firma real) y deja leer la caché (que sólo ve el service role)
    const r = await fetch(`${Deno.env.get("SUPABASE_URL")}/rest/v1/fa_cache?select=key&limit=1`, { headers: tok.startsWith("sb_") ? { apikey: tok } : { apikey: tok, Authorization: `Bearer ${tok}` } });
    return r.ok && ((await r.json()) as unknown[]).length > 0;
  } catch { return false; }
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  const url = new URL(req.url);
  if (req.method === "GET") {
    if (url.searchParams.get("selftest")) return json(await selftest());
    return json({ ok: true });
  }

  // permiso: sesión de un correo aprobado
  const auth = req.headers.get("Authorization") ?? "";
  // rutina diaria (GitHub Actions) con la llave service role: sólo puede traducir
  if (await isService(auth, req.headers.get("apikey") ?? "")) {
    let b: any = {};
    try { b = await req.json(); } catch { /* vacío */ }
    if (b.action !== "translate") return json({ error: "acción no permitida" }, 403);
    const texts = (Array.isArray(b.texts) ? b.texts : []).slice(0, 60).map((t: unknown) => String(t ?? "").slice(0, 600));
    return json({ es: await toSpanish(texts, sbAdmin) });
  }
  const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_ANON_KEY")!, {
    global: { headers: { Authorization: auth } }, auth: { persistSession: false },
  });
  const { data: allowed, error } = await sb.rpc("qx_allowed");
  if (error || allowed !== true) return json({ error: "no_autorizado" }, 403);

  let body: any = {};
  try { body = await req.json(); } catch { /* vacío */ }
  // invitados (usuarios anónimos): topes diarios por acción; a los correos aprobados no se les cuenta nada
  const lim = GUEST_LIMITS[String(body.action)];
  if (lim) {
    const { data: okTake, error: eTake } = await sb.rpc("qx_guest_take", { kind: String(body.action), per_user: lim[0], all_guests: lim[1] ?? null });
    if (eTake || okTake !== true) return json({ error: "limite_invitado" }, 429);
  }
  const clean = (x: unknown) => String(x ?? "").trim().toUpperCase();
  try {
    switch (body.action) {
      case "company": {
        const s = clean(body.symbol);
        if (!SYM.test(s)) return json({ error: "símbolo inválido" }, 400);
        return json(await company(s));
      }
      case "history": {
        const syms = [...new Set((body.symbols ?? []).map(clean).filter((s: string) => SYM.test(s)))].slice(0, 40) as string[];
        const years = Math.min(11, Math.max(1, Number(body.years) || 3));
        return json(await history(syms, years));
      }
      case "brief": {
        const syms = [...new Set((body.symbols ?? []).map(clean).filter((s: string) => SYM.test(s)))].slice(0, 30) as string[];
        return json(await brief(syms));
      }
      case "quotes": {
        const syms = [...new Set((body.symbols ?? []).map(clean).filter((s: string) => SYM.test(s)))].slice(0, 60) as string[];
        return json({ quotes: await snapshots(syms), at: new Date().toISOString() });
      }
      case "search": {
        const q = String(body.q ?? "").trim().slice(0, 40);
        if (q.length < 1) return json({ result: [] });
        const r = await cached(`fh:search:${q.toLowerCase()}`, 7 * DAY, () => fh(`search?q=${encodeURIComponent(q)}&exchange=US`));
        const result = (r?.result ?? []).filter((x: any) => SYM.test(x.symbol) && !x.symbol.includes("."))
          .slice(0, 10).map((x: any) => ({ symbol: x.symbol, name: x.description, type: x.type }));
        return json({ result });
      }
      case "news": {
        const syms = [...new Set((body.symbols ?? []).map(clean).filter((s: string) => SYM.test(s)))].slice(0, 12) as string[];
        return json(await news(syms));
      }
      case "copilot": {
        const s = clean(body.symbol);
        if (!SYM.test(s)) return json({ error: "símbolo inválido" }, 400);
        const question = String(body.question ?? "").trim().slice(0, 300);
        if (question.length < 3) return json({ error: "escribe una pregunta" }, 400);
        const name = String(body.name ?? s).slice(0, 120);
        const metrics = String(body.metrics ?? "").slice(0, 3000);
        return json(await copilot(s, name, question, metrics, { cached, cikMap, ua: UA }));
      }
      default:
        return json({ error: "acción desconocida" }, 400);
    }
  } catch (e) {
    return json({ error: (e as Error).message }, 502);
  }
});
