// Pruebas del tablero fundamental (docs/fundamental/calc.js). Corre con: node tests/test_fundamental.js
const assert = require("assert");
const Q = require("../docs/fundamental/calc.js");
const near = (a, b, tol, msg) => assert(Math.abs(a - b) <= tol, `${msg}: ${a} vs ${b}`);
let n = 0;
const t = (name, f) => { f(); n++; console.log("ok", name); };

t("splits: un split 4:1 se ajusta hacia atrás", () => {
  const sh = Q.normSplits({ 2018: 5000, 2019: 4900, 2020: 19000, 2021: 18500 });
  near(sh[2018], 20000, 1, "2018"); near(sh[2019], 19600, 1, "2019"); near(sh[2021], 18500, 1, "2021");
});

t("DCF: flujo constante sin crecimiento es una perpetuidad", () => {
  // g = gt = 0: valor = base / r
  const v = Q.dcfValue({ base: 100, g: 0, gt: 0, r: 0.1, years: 10, netDebt: 0, shares: 10 });
  near(v.equity, 1000, 1e-6, "valor"); near(v.perShare, 100, 1e-6, "por acción");
  const v2 = Q.dcfValue({ base: 100, g: 0, gt: 0, r: 0.1, years: 10, netDebt: 300, shares: 10 });
  near(v2.perShare, 70, 1e-6, "resta deuda neta");
  assert.strictEqual(Q.dcfValue({ base: -5, g: 0, gt: 0, r: 0.1, years: 10 }), null);
});

t("DCF al revés devuelve el crecimiento que reproduce el precio", () => {
  const p = { base: 100, g: 0.05, gt: 0.03, r: 0.1, years: 10, netDebt: 0, shares: 10 };
  const price = Q.dcfValue({ ...p, g: 0.12 }).perShare;
  near(Q.impliedGrowth(p, price).g, 0.12, 1e-4, "g implícito");
});

t("riesgo: un activo que se mueve 2x el mercado tiene beta 2", () => {
  const m = Array.from({ length: 500 }, (_, i) => 0.01 * Math.sin(i * 1.7) + 0.0004);
  const r = m.map((x) => 2 * x);
  const s = Q.riskStats(r, m, 0.04);
  near(s.beta, 2, 1e-9, "beta"); near(s.corr, 1, 1e-9, "correlación");
  near(s.vol, 2 * Q.riskStats(m, m, 0.04).vol, 1e-9, "volatilidad");
  assert(s.maxDD <= 0 && s.var95 < 0);
});

t("caída máxima", () => { near(Q.maxDrawdown([100, 120, 60, 130, 65]), -0.5, 1e-12, "dd"); });

t("fundamentales, Piotroski, Altman y Buffett con una empresa sintética", () => {
  const ys = ["2019", "2020", "2021", "2022", "2023", "2024"];
  const mk = (f) => Object.fromEntries(ys.map((y, i) => [y, f(i)]));
  const sec = { series: {
    rev: mk((i) => 1000 * 1.06 ** i), gp: mk((i) => 600 * 1.07 ** i), ebit: mk((i) => 250 * 1.07 ** i), ni: mk((i) => 180 * 1.07 ** i),
    ocf: mk((i) => 220 * 1.07 ** i), capex: mk(() => 40), da: mk(() => 30), tax: mk(() => 40), pretax: mk(() => 220), int: mk(() => 10),
    sh: mk((i) => 100 - i), assets: mk(() => 1500), liab: mk(() => 700), ca: mk((i) => 500 + 10 * i), cl: mk(() => 300),
    eq: mk(() => 800), re: mk(() => 400), cash: mk(() => 100), ltd: mk(() => 200), std: mk(() => 0),
  }, sharesOut: { v: 95 } };
  const f = Q.fundamentals(sec, 50, {}, "Beverages");
  near(f.mcap, 4750, 1e-6, "valor de mercado"); near(f.netDebt, 100, 1e-9, "deuda neta");
  assert(f.roic > 0.15 && f.roe > 0.2 && f.shChg5 < 0 && !f.financial);
  const p = Q.piotroski(sec); assert(p.score >= 6, "piotroski " + p.score);
  assert.strictEqual(Q.altman(sec, f.mcap).zone, "segura");
  const b = Q.buffett(sec, f.mcap, 10000);
  assert(b.quality, "pasa las 5 reglas de calidad"); assert.strictEqual(b.items[5].ok, true);
  assert(Q.isFinancial("Banking") && !Q.isFinancial("Technology"));
});

t("portafolio: recomendaciones detectan concentración y falta de renta fija", () => {
  const h = (symbol, value, sector, etf) => ({ symbol, value, cost: null, price: 1, bucket: Q.assetBucket(symbol, { sector, country: "US", etf }) });
  const holdings = [h("NVDA", 6000, "Semiconductors"), h("AMD", 2000, "Semiconductors"), h("VOO", 2000, null, true)];
  const recs = Q.recommendations({ holdings, total: 10000, cash: 0, stats: { beta: 1.6, sharpe: 0.5, maxDD: -0.45 }, spyStats: { sharpe: 0.9, maxDD: -0.25 }, profile: "moderado", risk: null });
  const titles = recs.map((r) => r.title).join(" | ");
  assert(/NVDA pesa 60%/.test(titles), titles); assert(/Tecnología/.test(titles), titles);
  assert(/Renta fija/.test(titles), titles); assert(/Beta 1.60/.test(titles), titles);
  assert(/Ya tienes NVDA/.test(titles), titles); assert.strictEqual(recs[0].level, "alerta");
  assert.strictEqual(Q.assetBucket("BND", {}).cls, "bonds");
});

t("portafolio: serie con pesos de hoy y aporte al riesgo suma 1", () => {
  const days = Array.from({ length: 300 }, (_, i) => new Date(Date.UTC(2024, 0, 1 + i)).toISOString().slice(0, 10));
  const walk = (k) => { let x = 100; return days.map((_, i) => (x *= 1 + 0.01 * Math.sin(i * k) + 0.0003)); };
  const series = { SPY: { t: days, c: walk(1.1) }, A: { t: days, c: walk(1.1).map((x) => x * 2) }, B: { t: days, c: walk(2.3) } };
  const w = { A: 0.5, B: 0.4, __cash: 0.1 };
  const ps = Q.portfolioSeries(series, w);
  assert.strictEqual(ps.r.length, 299);
  const rc = Q.riskContrib(series, w, ps.syms);
  near(Object.values(rc.contrib).reduce((s, x) => s + x, 0), 1, 1e-9, "aportes");
});

t("DCF de dos etapas: ventas de 12 meses, margen, crecimiento que baja y tasa por beta", () => {
  const sec = { series: {
      rev: { 2021: 100, 2022: 130, 2023: 170, 2024: 220, 2025: 290, 2026: 380 },
      ocf: { 2024: 90, 2025: 120, 2026: 160 }, capex: { 2024: 2, 2025: 4, 2026: 8 } },
    ttm: { rev: { v: 500, end: "2026-07-26", fyEnd: "2026-01-25" }, ocf: { v: 210, end: "2026-07-26" }, capex: { v: 10, end: "2026-07-26" }, end: "2026-07-26" } };
  const p = Q.dcfDefaults(sec, { netDebt: -20, shares: 10 }, { rf10: 0.05, beta: 1 });
  assert.strictEqual(p.rev0, 500, "usa ventas de 12 meses"); assert(/12 meses/.test(p.revFrom));
  near(p.margin, 0.4, 0.002, "mediana de márgenes");
  near(p.g, 0.06 + 0.4 * (p.gRaw - 0.06), 1e-12, "40% del exceso sobre 6%"); assert(p.gRaw > 0.25);
  const nv = Q.dcfDefaults({ series: { rev: { 2021: 17, 2022: 27, 2023: 27, 2024: 61, 2025: 130, 2026: 216 } } }, null, {});
  near(nv.g, 0.25, 1e-12, "tope de 25%");
  const corta = Q.dcfDefaults({ series: { rev: { 2023: 87, 2024: 170, 2025: 252 } } }, null, {});
  assert.strictEqual(corta.gYears, 2); assert(corta.gRaw > 0.6 && corta.g > 0.2, "con 3 años de ventas usa 2 años de crecimiento");
  near(p.r, 0.095, 1e-12, "5% + 1.0 × 4.5%");
  near(Q.discountRate(0.05, 3).r, 0.12, 1e-12, "tope 12%"); near(Q.discountRate(0.03, 0).r, 0.08, 1e-12, "piso 8%");
  const v = Q.dcfValue(p);
  assert.strictEqual(v.rows.length, 10);
  near(v.rows[4].g, p.g, 1e-12, "año 5"); near(v.rows[9].g, 0.03, 1e-12, "año 10 = perpetuo"); near(v.rows[7].g, p.g + (0.03 - p.g) * 3 / 5, 1e-12, "año 8");
  near(v.rows[0].fcf, 500 * 0.4 * (1 + p.g), 1e-9, "flujo año 1");
  near(v.equity, v.pv + v.tv + 20, 1e-9, "suma el efectivo neto");
  const sc = Q.dcfScenarios(p);
  assert(sc.bear.perShare < sc.base.perShare && sc.base.perShare < sc.bull.perShare, "escenarios ordenados");
  const price = v.perShare * 0.8;
  const ig = Q.impliedGrowth(p, price);
  near(Q.dcfValue({ ...p, g: ig.g }).perShare, price, 1e-4, "crecimiento implícito reproduce el precio");
  const pr = Q.profitability({ series: { ni: { 2022: 10, 2023: 12, 2024: 15 }, eq: { 2022: 100, 2023: 100, 2024: 100 }, assets: { 2022: 200, 2023: 200, 2024: 300 },
    ebit: { 2022: 20, 2023: 20, 2024: 20 }, ltd: { 2024: 50 }, cash: { 2024: 50 } } });
  near(pr.roe[2], 0.15, 1e-12, "ROE"); near(pr.roa[2], 0.05, 1e-12, "ROA"); near(pr.roic[2], 20 * 0.79 / 100, 1e-12, "ROIC"); near(pr.roeMed, 0.12, 1e-12, "mediana");
  // método conservador (backtest Buffett) sigue igual
  const c = Q.dcfConservative(sec, { netDebt: 0, shares: 10 });
  near(c.base, (88 + 116 + 152) / 3, 1e-9, "promedio 3 años"); near(c.g, 0.08, 1e-12, "tope 8%");
});

const P = require("../docs/fundamental/profile.js");
const answersFor = (level) => {   // 0 = la opción más prudente en todo, 1 = la más arriesgada
  const a = {};
  for (const q of P.QUESTIONS) {
    if (q.kind === "num") a[q.id] = q.id === "f6" ? 25000 : 300;
    else if (q.kind === "many") a[q.id] = [0, 1];
    else {
      const order = q.opts.map((o, i) => [o[1], i]).sort((x, y) => x[0] - y[0]);
      a[q.id] = (level ? order[order.length - 1] : order[0])[1];
    }
  }
  return a;
};

t("perfil: respuestas prudentes dan conservador y arriesgadas dan agresivo", () => {
  assert.strictEqual(P.evaluate(answersFor(0)).profile, "conservador");
  const ev = P.evaluate(answersFor(1));
  assert.strictEqual(ev.profile, "agresivo"); assert.strictEqual(ev.amount, 25000); assert.strictEqual(ev.monthly, 300);
  assert.strictEqual(P.missing({}).length, P.QUESTIONS.filter((q) => q.kind === "one").length);
  assert.strictEqual(P.missing(answersFor(1)).length, 0);
});

t("perfil: el plazo corto y la falta de fondo de emergencia limitan el riesgo", () => {
  const a = answersFor(1);
  assert.strictEqual(P.evaluate({ ...a, o2: 0 }).profile, "conservador");
  assert.strictEqual(P.evaluate({ ...a, o2: 1 }).profile, "moderado_conservador");
  const sinFondo = P.evaluate({ ...a, f2: 0 });
  assert.strictEqual(sinFondo.profile, "moderado"); assert(sinFondo.caps.some((n) => /emergencia/.test(n)) && sinFondo.notes.some((n) => /3 a 6 meses/.test(n)));
});

t("portafolios: 4 por perfil (5 en crecimiento y agresivo), pesos suman 100% y siguen la mezcla del perfil", () => {
  for (const lvl of [0, 1]) {
    const a = answersFor(lvl), ev = P.evaluate(a), ps = P.buildPortfolios(ev, a);
    const big = ev.profile === "agresivo" || ev.profile === "crecimiento";
    assert.strictEqual(ps.length, big ? 5 : 4); assert.strictEqual(ps[0].id, "sp");
    assert.strictEqual(ps.some((p) => p.id === "tilt"), big, "apuesta sólo en crecimiento y agresivo");
    for (const p of ps) {
      near(Object.values(p.w).reduce((s, x) => s + x, 0), 1, 1e-9, p.name);
      for (const s of Object.keys(p.w)) assert(P.ASSET[s], "ETF sin clase: " + s);
    }
    near(ps[0].mix.eq, P.MIX[ev.profile].eq, 0.011, "acciones del pegado al S&P"); near(ps[0].w.VOO, ps[0].mix.eq, 1e-9, "acciones 100% VOO");
  }
  const a = answersFor(1), ps = P.buildPortfolios(P.evaluate(a), a);
  assert.strictEqual(ps[3].id, "sat"); near(ps[3].w.JQUA * 2, ps[3].sat, 0.011, "satélite: mitad JQUA");
  assert(ps[3].sat <= 0.2 + 1e-9, "satélite máximo 20%");
  assert(!ps.some((p) => p.w.QUAL || p.w.MOAT || p.w.VB), "sin QUAL, MOAT ni VB");
});

t("referencia justa y baja volatilidad en perfiles cautos", () => {
  const a = answersFor(1), q = P.evaluate(a);
  for (const prof of P.PROFILE_ORDER) {
    const ev = P.withProfile(q, prof), ref = P.referenceWeights(ev, a);
    near(Object.values(ref).reduce((s, x) => s + x, 0), 1, 1e-9, "referencia suma 100% " + prof);
    near(ref.VOO, P.MIX[prof].eq, 0.011, "acciones de la referencia " + prof);
    const ps = P.buildPortfolios(ev, a), cautious = ["conservador", "moderado_conservador", "moderado"].includes(prof);
    assert.strictEqual(!!ps[1].w.USMV, cautious, "USMV en el sencillo sólo si es cauto: " + prof);
    for (const p of ps) near(Object.values(p.w).reduce((s, x) => s + x, 0), 1, 1e-9, p.name + " " + prof);
  }
});

t("perfil a mano: cambia la mezcla y avisa contra el cuestionario; sin cuestionario usa supuestos generales", () => {
  const a = answersFor(1), q = P.evaluate(a);
  const m = P.withProfile(q, "conservador");
  assert.strictEqual(m.profile, "conservador"); assert.strictEqual(m.idx, 0); assert.strictEqual(m.quizProfile, q.profile); assert.strictEqual(m.manual, q.profile !== "conservador");
  near(P.buildPortfolios(m, a)[0].mix.eq, P.MIX.conservador.eq, 0.011, "acciones conservador");
  assert.strictEqual(P.withProfile(q, q.profile).manual, false);
  const n = P.withProfile(null, "agresivo");
  assert(n.noQuiz && n.manual && n.level === 1 && n.amount === 10000);
  const ps = P.buildPortfolios(n, {});
  assert.strictEqual(ps.length, 5); near(ps[0].mix.eq, P.MIX.agresivo.eq, 0.011, "acciones agresivo");
  near(ps[0].w.VOO, 1, 1e-9, "agresivo pegado al S&P = 100% VOO");
  const tilt = ps.find((p) => p.id === "tilt"); assert(tilt.bet); near(tilt.w.QQQ, 0.3, 1e-9, "apuesta agresivo 30% QQQ");
  const c = P.buildPortfolios(P.withProfile(null, "crecimiento"), {}).find((p) => p.id === "tilt");
  near(c.w.QQQ + c.w.VOO, 0.85, 1e-9, "apuesta crecimiento 85% acciones"); near(c.w.QQQ, 0.425, 0.006, "apuesta crecimiento mitad QQQ"); near(c.w.BND, 0.15, 1e-9, "apuesta crecimiento bonos");
  for (const p of ps) near(Object.values(p.w).reduce((s, x) => s + x, 0), 1, 1e-9, p.name);
  assert.strictEqual(P.withProfile(q, "otro"), q);
});

const fakeSeries = (days, f) => ({ t: days, c: days.map((_, i) => 100 * f(i)) });
const bdays = Array.from({ length: 2600 }, (_, i) => new Date(Date.UTC(2016, 0, 4 + Math.floor(i * 7 / 5)))).map((d) => d.toISOString().slice(0, 10));

t("simulación histórica: aportes, rendimiento compuesto y SPY con las mismas fechas", () => {
  const S = { SPY: fakeSeries(bdays, (i) => 1.0003 ** i), A: fakeSeries(bdays, (i) => 1.0002 ** i), B: fakeSeries(bdays, () => 1) };
  const bt = P.backtest(S, { A: 0.5, B: 0.5 }, { initial: 1000, monthly: 100 });
  assert(bt && bt.months > 100);
  near(bt.contributed, 1000 + 100 * bt.months, 1e-6, "aportado");
  assert(bt.final > bt.contributed && bt.finalSpy > bt.final, "SPY sube más rápido");
  assert(bt.maxDD > -1e-9, "sin caídas");
  const solo = P.backtest(S, { A: 1 }, { initial: 1000 });
  near(solo.cagr, P.backtest(S, { A: 0.5, B: 0.5 }, { initial: 1000 }).cagr * 2, 0.01, "mitad en efectivo, mitad del rendimiento (aprox.)");
});

t("Monte Carlo: percentiles ordenados y efectivo puro sin pérdidas", () => {
  let x = 100; const walk = bdays.map((_, i) => (x *= 1 + 0.012 * Math.sin(i * 0.9) + 0.0003));
  const S = { VTI: { t: bdays, c: walk }, BND: fakeSeries(bdays, (i) => 1 + 0.00005 * i), BIL: fakeSeries(bdays, (i) => 1 + 0.0001 * i) };
  const mc = P.monteCarlo(S, { VTI: 0.6, BND: 0.4 }, { years: 10, initial: 10000, monthly: 0, paths: 500, rf: 0.04 });
  assert(mc.p10 < mc.p50 && mc.p50 < mc.p90, "percentiles");
  assert.strictEqual(mc.bands.length, 11);
  near(mc.expGross, 0.6 * 0.065 + 0.4 * 0.043, 1e-12, "rendimiento esperado antes de comisiones");
  near(mc.expRet, mc.expGross - (0.6 * 0.0003 + 0.4 * 0.0003), 1e-12, "menos comisión de cada ETF");
  assert(mc.real.p50 < mc.p50, "después de ISR e inflación queda menos");
  const sinCom = P.monteCarlo(S, { VTI: 0.6, BND: 0.4 }, { years: 10, initial: 10000, monthly: 0, paths: 500, rf: 0.04, fees: false });
  assert(sinCom.p50 > mc.p50, "las comisiones restan");
  const nada = P.monteCarlo(S, { VTI: 0.6, BND: 0.4 }, { years: 10, initial: 10000, monthly: 0, paths: 500, rf: 0.04, inflation: 0, isr: 0 });
  near(nada.real.p50, nada.p50, 1e-6, "sin inflación ni ISR, real = nominal");
  const cash = P.monteCarlo(S, { BIL: 1 }, { years: 5, initial: 1000, paths: 200, rf: 0.04 });
  assert(cash.probBelow < 0.05 && cash.probDD30 === 0, "efectivo");
  const again = P.monteCarlo(S, { VTI: 0.6, BND: 0.4 }, { years: 10, initial: 10000, monthly: 0, paths: 500, rf: 0.04 });
  assert.strictEqual(again.p50, mc.p50, "misma semilla, mismo resultado");
});

t("mezcla actual por clase de activo", () => {
  const hs = [{ symbol: "VOO", value: 600 }, { symbol: "BND", value: 200 }, { symbol: "AAPL", value: 100, prof: { country: "US" } }];
  const m = P.mixOf(hs, 100, Q.assetBucket);
  near(m.eq, 0.7, 1e-12, "acciones"); near(m.bond, 0.2, 1e-12, "bonos"); near(m.cash, 0.1, 1e-12, "efectivo");
});

t("Sharpe del backtest: con T-bills como tasa libre", () => {
  let x = 100; const walk = bdays.map((_, i) => (x *= 1 + 0.01 * Math.sin(i * 0.7) + 0.0004));
  const S = { SPY: { t: bdays, c: walk }, A: { t: bdays, c: walk }, BIL: fakeSeries(bdays, (i) => 1.0001 ** i) };
  const a = P.backtest(S, { A: 1 }, { initial: 1000 }), b = P.backtest({ SPY: S.SPY, A: S.A }, { A: 1 }, { initial: 1000 });
  assert(a.sharpe > 0 && b.sharpe > a.sharpe, "restar la tasa libre baja el Sharpe");
});

t("múltiplos en la historia: P/U por año y veredicto contra su mediana", () => {
  const t = [], c = [];
  for (const y of ["2019", "2020", "2021", "2022"]) { t.push(y + "-06-01", y + "-12-30"); c.push(50, y === "2022" ? 200 : 100); }
  const sec = { series: { sh: { 2019: 10, 2020: 10, 2021: 10, 2022: 10 }, ni: { 2019: 50, 2020: 100, 2021: 100, 2022: 100 },
    rev: { 2019: 500, 2020: 500, 2021: 500, 2022: 500 }, eq: { 2022: 400 }, ocf: { 2022: 120 }, capex: { 2022: 20 } } };
  const h = Q.multiplesHistory(sec, { t, c });
  near(h.pe["2019"], 20, 1e-9, "P/U 2019"); near(h.pe["2022"], 20, 1e-9, "P/U 2022"); near(h.pe["2021"], 10, 1e-9, "P/U 2021");
  near(h.ps["2020"], 2, 1e-9, "P/V"); near(h.pfcf["2022"], 20, 1e-9, "P/FCF"); near(h.pb["2022"], 5, 1e-9, "P/VL");
  near(h.peg["2022"], 20 / (((100 / 10) / (50 / 10)) ** (1 / 3) - 1) / 100, 1e-9, "PEG");
  const st = Q.multipleStat(h.pe, 30);
  near(st.med, 15, 1e-9, "mediana"); assert.strictEqual(st.verdict, "alto");
  assert.strictEqual(Q.multipleStat(h.pe, 15).verdict, "normal"); assert.strictEqual(Q.multipleStat(h.pe, 9).verdict, "bajo");
  assert.strictEqual(Q.multipleStat({ 2022: 10 }, 9).verdict, undefined, "sin historia no hay veredicto");
  // dividendos: el precio ajustado se corrige hacia arriba en años anteriores
  const d = Q.multiplesHistory({ series: { ...sec.series, div: { 2022: 100 } } }, { t, c });
  near(d.pe["2021"], 10 * (1 + 100 / 2000), 1e-9, "corrige el ajuste por dividendos");
});

t("DCF: resta los pagos a empleados en acciones (SBC) del flujo libre", () => {
  const base = { rev: { 2023: 100, 2024: 100, 2025: 100, 2026: 100 }, ocf: { 2024: 30, 2025: 30, 2026: 30 }, capex: { 2024: 5, 2025: 5, 2026: 5 } };
  const sin = Q.dcfDefaults({ series: base }, null, {});
  near(sin.margin, 0.25, 1e-12, "sin dato de SBC: margen igual que antes"); assert.strictEqual(sin.hasSbc, false);
  const con = Q.dcfDefaults({ series: { ...base, sbc: { 2024: 10, 2025: 10, 2026: 10 } } }, null, {});
  near(con.margin, 0.15, 1e-12, "margen después de SBC"); near(con.marginNoSbc, 0.25, 1e-12, "margen antes de SBC"); near(con.sbcShare, 0.1, 1e-12, "SBC 10% de ventas");
  // 12 meses sin dato de SBC: usa el % de ventas de los años fiscales
  const t12 = Q.dcfDefaults({ series: { ...base, sbc: { 2024: 10, 2025: 10, 2026: 10 } },
    ttm: { rev: { v: 200, end: "2026-09-30", fyEnd: "2026-06-30" }, ocf: { v: 60, end: "2026-09-30" }, capex: { v: 10, end: "2026-09-30" } } }, null, {});
  near(t12.margin, 0.15, 1e-12, "12m: (60 − 10 − 10% × 200) / 200");
});

t("múltiplos: precio al cierre del año fiscal, no al 31 de diciembre", () => {
  assert.strictEqual(Q.fiscalEnd({ fyEnds: { 2024: "2025-01-26" } }, "2024"), "2025-01-26");
  assert.strictEqual(Q.fiscalEnd({ ttm: { rev: { fyEnd: "2026-01-25" } } }, "2023"), "2024-01-25", "año que cierra en enero");
  assert.strictEqual(Q.fiscalEnd({ ttm: { rev: { fyEnd: "2025-09-27" } } }, "2023"), "2023-09-27", "año que cierra en septiembre");
  assert.strictEqual(Q.fiscalEnd({}, "2023"), "2023-12-31");
  // año fiscal 2023 que cierra en enero 2024: toma el precio de enero 2024 (300), no el de diciembre 2023 (100)
  const px = { t: ["2023-06-01", "2023-12-29", "2024-01-26", "2024-06-03"], c: [50, 100, 300, 400] };
  const sec = { series: { sh: { 2023: 10 }, ni: { 2023: 100 }, rev: { 2023: 1000 } }, fyEnds: { 2023: "2024-01-28" } };
  near(Q.multiplesHistory(sec, px).pe["2023"], 30, 1e-9, "P/U con precio del cierre fiscal");
});

t("múltiplos de 12 meses con cifras de la SEC (misma base que la historia)", () => {
  const sec = { series: { rev: { 2025: 800 }, ni: { 2025: 80 }, sh: { 2025: 10 }, eq: { 2025: 300 } },
    ttm: { rev: { v: 1000, end: "2026-09-30" }, ni: { v: 100, end: "2026-09-30" }, ocf: { v: 150, end: "2026-09-30" }, capex: { v: 50, end: "2026-09-30" },
           ebit: { v: 120, end: "2026-09-30" }, da: { v: 30, end: "2026-09-30" }, eq: { v: 400, end: "2026-09-30" }, cash: { v: 100, end: "2026-09-30" } } };
  const f = Q.fundamentals(sec, 200, {}, "Technology");
  near(f.ttmMult.pe, 20, 1e-9, "P/U 12m"); near(f.ttmMult.ps, 2, 1e-9, "P/V 12m"); near(f.ttmMult.pfcf, 20, 1e-9, "P/FCF 12m");
  near(f.ttmMult.pb, 5, 1e-9, "P/VL"); near(f.ttmMult.evEbitda, 1900 / 150, 1e-9, "EV/EBITDA");
});

t("perfil CNBV (Anexo 3): elementos del perfil, faltantes = lo más prudente, préstamo limita, restricciones", () => {
  const ids = new Set(P.QUESTIONS.map((q) => q.id));
  for (const id of ["k0", "k0b", "k3b", "k3c", "k3d", "f8", "f9", "f4b", "p9", "p10"]) assert(ids.has(id), "falta pregunta " + id);
  // escalas con palabras, no sólo números (apartado B)
  for (const q of P.QUESTIONS) if (q.opts) for (const o of q.opts) assert(/[a-záéíóúñ]{2}/i.test(o[0]), "opción sólo numérica: " + q.id + " " + o[0]);
  const a = answersFor(1), full = P.evaluate(a);
  const sinDatos = { ...a }; delete sinDatos.t1; delete sinDatos.t2; delete sinDatos.t3;
  const e = P.evaluate(sinDatos);
  assert(e.will < full.will, "faltantes bajan la disposición"); assert(e.notes.some((n) => /más prudente/.test(n)));
  assert.strictEqual(P.evaluate({}).profile, "conservador", "sin respuestas = conservador");
  const prestamo = P.evaluate({ ...a, f8: 2 });
  assert.strictEqual(prestamo.profile, "moderado_conservador"); assert(prestamo.caps.some((c) => /préstamo/.test(c)));
  const esg = P.buildPortfolios(full, { ...a, p7: 1, p9: [1] });
  assert(esg[1].w.ESGV && !esg[1].w.VTI, "restricción de combustibles fósiles usa ESG");
  assert(P.evaluate({ ...a, p8: 1, p9: [3] }).notes.every((n) => !/^Cripto/.test(n)), "sin nota de cripto si la excluyó");
});

t("perfil CNBV: categorías con riesgo y rendimiento crecientes y confirmación cada 2 años", () => {
  const tab = P.profileTable();
  assert.deepStrictEqual(tab.map((r) => r.profile), P.PROFILE_ORDER);
  for (let i = 1; i < tab.length; i++) {
    assert(tab[i].eq > tab[i - 1].eq && tab[i].expected > tab[i - 1].expected && tab[i].drop < tab[i - 1].drop, "riesgo-rendimiento " + tab[i].profile);
  }
  for (const txt of Object.values(P.PROFILE_TEXT)) assert(!/nervios|valiente|mejor/i.test(txt), "juicio de valor: " + txt);
  const now = Date.parse("2026-11-26T00:00:00Z");
  assert.strictEqual(P.needsReview("2024-11-01T00:00:00Z", null, now), true);
  assert.strictEqual(P.needsReview("2024-11-01T00:00:00Z", "2026-01-01T00:00:00Z", now), false);
  assert.strictEqual(P.needsReview("2026-01-01T00:00:00Z", null, now), false);
  assert.strictEqual(P.needsReview(null, null, now), false);
});

t("Lectura QX: calidad y precio, igual para todos y sin verbos de acción", () => {
  const yrs = [2019, 2020, 2021, 2022, 2023, 2024, 2025];
  const ser = (f) => Object.fromEntries(yrs.map((y, i) => [y, f(i)]));
  const sec = { series: { ni: ser(() => 100), eq: ser(() => 400), ltd: ser(() => 50), ocf: ser(() => 130), capex: ser(() => 30),
                          sh: ser(() => 1000), rev: ser((i) => 1000 * Math.pow(1.03, i)) } };
  const cv = Q.dcfValue(Q.dcfConservative(sec, { netDebt: 0, shares: 1000 })).equity;
  const f = (ratio) => ({ mcap: cv * ratio, netDebt: 0, shares: 1000, financial: false });
  const r = (s2, k) => Q.reading(s2, f(k));
  assert.strictEqual(r(sec, 0.6).quality, "alta"); assert.strictEqual(r(sec, 0.6).price, "descuento");
  assert.strictEqual(r(sec, 1.2).price, "razonable");
  assert.strictEqual(r(sec, 2.1).price, "exigente"); assert.strictEqual(r(sec, 2.1).quality, "alta");
  assert.strictEqual(Q.reading(sec, { ...f(1), financial: true }), null);
  assert(!/comprar|vender|mantener/i.test(r(sec, 2.1).text), "sin verbos de acción: " + r(sec, 2.1).text);
  assert.strictEqual(Q.tradeLabel, undefined, "ya no hay etiqueta personalizada");
  const weak = JSON.parse(JSON.stringify(sec)); weak.series.ni[2021] = -10; weak.series.sh[2025] = 1200;
  assert.strictEqual(r(weak, 1).q, 3); assert.strictEqual(r(weak, 1).quality, "media");
});

t("DCF: flujo antes de intereses con WACC, sin contar la deuda dos veces", () => {
  // La tasa: con deuda el WACC queda entre el costo de la deuda después de impuestos y el de las acciones
  const d0 = Q.discountRate(0.04, 1);
  const d1 = Q.discountRate(0.04, 1, { mcap: 600, debt: 400, interest: 24, tax: 0.25 });
  near(d1.wE, 0.6, 1e-9, "peso de las acciones");
  near(d1.wacc, 0.6 * d0.r + 0.4 * 0.06 * 0.75, 1e-9, "WACC");
  assert(d1.r < d0.r, "con deuda la tasa baja");
  // El margen suma de vuelta los intereses después de impuestos
  const yrs = ["2021", "2022", "2023", "2024", "2025"], ser = (v) => Object.fromEntries(yrs.map((y) => [y, v]));
  const sec = { series: { rev: ser(1000), ocf: ser(150), capex: ser(50), int: ser(40), tax: ser(25), pretax: ser(100) } };
  const p = Q.dcfDefaults(sec, { netDebt: 400, debt: 400, mcap: 600, shares: 10, fy: "2025" }, { rf10: 0.04, beta: 1 });
  near(p.margin, (150 - 50 + 40 * 0.75) / 1000, 1e-9, "margen de la empresa");
  assert(p.wE < 1 && p.r === Q.clip(p.wacc, 0.06, 0.12));
});

t("DCF: ola de inversión, segunda opinión por NOPAT y capex faltante = sin dato", () => {
  const yrs = ["2019", "2020", "2021", "2022", "2023", "2024", "2025"];
  const ser = (f) => Object.fromEntries(yrs.map((y, i) => [y, f(i)]));
  // 5 años normales (inversión = depreciación) y 2 de ola de inversión (inversión 4x)
  const sec = { series: { rev: ser((i) => 1000 * 1.1 ** i), ocf: ser((i) => 300 * 1.1 ** i), da: ser((i) => 50 * 1.1 ** i),
    capex: ser((i) => (i >= 5 ? 200 : 50) * 1.1 ** i), ebit: ser((i) => 280 * 1.1 ** i), tax: ser(() => 20), pretax: ser(() => 100),
    ni: ser((i) => 220 * 1.1 ** i), eq: ser((i) => 800 * 1.1 ** i) } };
  const p = Q.dcfDefaults(sec, { netDebt: 0, shares: 10 }, { rf10: 0.04, beta: 1 });
  near(p.margin, 0.25, 1e-9, "la mediana de 7 años no se deja llevar por 2 años de ola");
  near(p.marginMaint, 0.25, 1e-9, "mantenimiento = depreciación");
  assert(p.capexToDa > 3.9, "detecta la ola");
  near(p.nopatMargin, 0.28 * 0.8, 1e-9, "NOPAT");
  const e = Q.dcfEbit(p);
  assert(e && e.perShare > 0, "valor por NOPAT");
  // con ROIC infinito (sin reinversión) y g = gt el valor es la perpetuidad del NOPAT
  const flat = Q.dcfEbit({ rev0: 1000, nopatMargin: 0.1, roic: 1e9, g: 0.03, gt: 0.03, r: 0.08, years: 10, stage1: 5, netDebt: 0, shares: 1 });
  near(flat.equity, (1000 * 0.1 * 1.03) / (0.08 - 0.03), 1e-6, "perpetuidad");
  // capex que falta un año: ese año no cuenta (no se toma como cero)
  const hole = { series: { ocf: { 2019: 100, 2020: 100, 2021: 100 }, capex: { 2019: 40, 2021: 40 }, rev: { 2019: 1000, 2020: 1000, 2021: 1000 } } };
  const f2 = Q.fundamentals(hole, 10, {}, "Technology");
  assert.strictEqual(f2.fcfSeries[2020], undefined, "año sin capex = sin dato");
  assert.strictEqual(f2.fcfSeries[2021], 60);
});

t("balance: un renglón que falta en el último 10-K usa el anterior con nota, no cero", () => {
  const sec = { series: { rev: { 2024: 100, 2025: 120 }, ni: { 2024: 10, 2025: 12 }, cash: { 2024: 5, 2025: 6 },
                          sti: { 2023: 30, 2024: 40 }, ltd: { 2024: 10, 2025: 10 } } };
  const f = Q.fundamentals(sec, 10, { marketCapitalization: 1000 }, "Technology");
  near(f.cash, 6 + 40, 1e-9, "efectivo + inversiones del año anterior");
  assert(f.notes.some((x) => /Inversiones de corto plazo: falta en el 10-K de 2025; se usa el de 2024/.test(x)));
  assert.strictEqual(f.notes.length, 1, "la nota no se repite");
});

t("Altman: Z'' para no manufactureras, Z original para manufactureras", () => {
  const sec = { series: { assets: { 2025: 1000 }, liab: { 2025: 400 }, eq: { 2025: 600 }, ca: { 2025: 300 }, cl: { 2025: 200 }, re: { 2025: 200 },
                          ebit: { 2025: 100 }, rev: { 2025: 800 } } };
  const sw = Q.altman(sec, 2000, "Software"), mf = Q.altman(sec, 2000, "Machinery");
  assert.strictEqual(sw.model, "Z''"); assert.strictEqual(mf.model, "Z");
  near(sw.z, 6.56 * 0.1 + 3.26 * 0.2 + 6.72 * 0.1 + 1.05 * 1.5, 1e-9, "Z''");
  near(mf.z, 1.2 * 0.1 + 1.4 * 0.2 + 3.3 * 0.1 + 0.6 * 5 + 1.0 * 0.8, 1e-9, "Z");
});

t("TIR, tasa de cada mes, efectivo con interés y Sharpe con la tasa de su época", () => {
  // TIR: meter 100 y sacar 110 un año después = 10%
  near(Q.xirr([{ d: "2025-01-01", v: -100 }, { d: "2026-01-01", v: 110 }]), 0.10, 2e-3, "TIR de un año");
  // dos compras: 100 hace 2 años y 100 hace 1 año, hoy valen 231 -> 10% al año (121 + 110)
  near(Q.xirr([{ d: "2024-01-01", v: -100 }, { d: "2025-01-01", v: -100 }, { d: "2026-01-01", v: 231 }]), 0.10, 2e-3, "TIR con dos compras");
  assert.strictEqual(Q.xirr([{ d: "2025-01-01", v: -100 }]), null);
  const rs = Q.rfSeries(["2016-03-04", "2016-04-01", "2023-05-02"], { "2016-03": 0.003, "2016-04": 0.002, "2023-05": 0.05 }, 0.04);
  assert.deepStrictEqual(rs, [0.003, 0.002, 0.05]);
  // el efectivo gana la tasa: 100% efectivo al 5% anual rinde ~5% en un año
  const days = bdays.slice(0, 253), S = { SPY: fakeSeries(days, (i) => 1 + 0.0004 * i), AAA: fakeSeries(days, (i) => 1 + 0.0004 * i) };
  const ps = Q.portfolioSeries(S, { AAA: 0.5, __cash: 0.5 }, { rf: 0.05 });
  const st = Q.riskStats(ps.r, ps.m, 0.05, ps.rf);
  const sinInteres = Q.riskStats(Q.portfolioSeries(S, { AAA: 0.5, __cash: 0.5 }).r, ps.m, 0.05);
  assert(st.ann > sinInteres.ann, "el efectivo con interés rinde más que el efectivo en cero");
  // Sharpe: la misma serie con tasa 0% en su época da un Sharpe mayor que con la tasa de hoy (5%)
  const r = ps.m.map((x, i) => x + 0.002 * Math.sin(i));
  const hoy = Q.riskStats(r, ps.m, 0.05), epoca = Q.riskStats(r, ps.m, 0.05, r.map(() => 0));
  assert(epoca.sharpe > hoy.sharpe, "Sharpe con la tasa de su época");
});

t("recompras netas y Monte Carlo con meses reales, retención de dividendos e ISR de SIC", () => {
  const f = Q.fundamentals({ series: { rev: { 2024: 100, 2025: 110 }, ni: { 2024: 10, 2025: 12 }, sh: { 2024: 1000, 2025: 980 }, buyback: { 2025: 50 } } }, 10, {}, "Software");
  near(f.netBuyback, 1000 / 980 - 1, 1e-12, "recompra neta = baja real de acciones");
  let x = 100; const walk = bdays.map((_, i) => (x *= 1 + 0.012 * Math.sin(i * 0.9) + 0.0003));
  const S = { VTI: { t: bdays, c: walk }, BND: fakeSeries(bdays, (i) => 1 + 0.00005 * i) };
  const o = { years: 10, initial: 10000, monthly: 0, paths: 400, rf: 0.04 };
  const boot = P.monteCarlo(S, { VTI: 0.6, BND: 0.4 }, o), norm = P.monteCarlo(S, { VTI: 0.6, BND: 0.4 }, { ...o, method: "normal" });
  assert.strictEqual(boot.method, "bootstrap"); assert.strictEqual(norm.method, "normal");
  assert(boot.p10 < boot.p50 && boot.p50 < boot.p90);
  const w30 = P.monteCarlo(S, { VTI: 0.6, BND: 0.4 }, { ...o, withholding: 0.30 }), w10 = P.monteCarlo(S, { VTI: 0.6, BND: 0.4 }, { ...o, withholding: 0.10 });
  near(w30.expRet - w10.expRet, -0.6 * 0.013 * 0.20, 1e-12, "sin W-8BEN retienen 20 puntos más del dividendo");
  // SIC: el ISR es sobre la ganancia real, así que deja más que 10% sobre la ganancia nominal
  const sic = P.monteCarlo(S, { VTI: 0.6, BND: 0.4 }, { ...o, isrMode: "sic", isr: 0.10 }), ext = P.monteCarlo(S, { VTI: 0.6, BND: 0.4 }, { ...o, isrMode: "ext", isr: 0.10 });
  assert(sic.real.p50 > ext.real.p50, "ISR sobre ganancia actualizada por inflación");
});

t("meta con fecha: probabilidad de llegar, aporte necesario y costo anual", () => {
  let x = 100; const walk = bdays.map((_, i) => (x *= 1 + 0.012 * Math.sin(i * 0.9) + 0.0003));
  const S = { VTI: { t: bdays, c: walk }, BND: fakeSeries(bdays, (i) => 1 + 0.00005 * i) };
  const W = { VTI: 0.6, BND: 0.4 }, o = { years: 10, initial: 10000, monthly: 0, paths: 400, rf: 0.04, seed: 7 };
  const sinMeta = P.monteCarlo(S, W, o);
  assert.strictEqual(sinMeta.probGoal, null, "sin meta no hay probabilidad");
  const facil = P.monteCarlo(S, W, { ...o, goal: 1000 }), dificil = P.monteCarlo(S, W, { ...o, goal: 1e6 });
  assert(facil.probGoal > 0.95 && dificil.probGoal < 0.05, "meta chica casi segura, meta enorme casi imposible");
  const meta = 40000, plan = P.goalPlan(S, W, { ...o, goal: meta });
  assert(plan.monthly > 0 && !plan.already, "hay que aportar algo");
  const con = P.monteCarlo(S, W, { ...o, goal: meta, monthly: plan.monthly, paths: 500 });
  const menos = P.monteCarlo(S, W, { ...o, goal: meta, monthly: Math.max(0, plan.monthly - 60), paths: 500 });
  assert(con.probGoal >= 0.8, "con el aporte sugerido llega en 80% de los escenarios");
  assert(menos.probGoal < 0.8, "con bastante menos ya no llega");
  assert(P.goalPlan(S, W, { ...o, goal: 5000 }).already, "meta menor a lo que ya tienes: no hace falta aportar");
  assert.strictEqual(P.goalPlan(S, W, { ...o, goal: 0 }), null);
  near(P.costOf({ VOO: 0.6, BND: 0.3, GLD: 0.1 }), 0.6 * 0.0003 + 0.3 * 0.0003 + 0.1 * 0.004, 1e-12, "costo ponderado");
});

console.log(`\n${n} pruebas OK`);
