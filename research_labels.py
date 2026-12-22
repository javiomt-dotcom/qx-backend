"""Investigación: ¿cómo les fue a las etiquetas Comprar / Mantener / Vender de QX Fundamental?

Misma prueba honesta que research_buffett.py (se reusan sus funciones y datos):
- Fundamentales point-in-time de SEC EDGAR (sólo 10-K publicados ANTES de cada fecha).
- Universo de cada fecha: las 1,000 acciones con más dólares negociados (incluye deslistadas), precio >= $5.
- Precios Alpaca SIP desde 2016, con dividendos. Cada trimestre (primera sesión de enero, abril, julio y octubre)
  se etiqueta a cada empresa con la regla y se mide cuánto rindió hasta el siguiente trimestre.

Regla FIJADA ANTES DE VER RESULTADOS (2026-12-05, igual a la de la página). No se ajusta después:
  Calidad = cuántas de las 5 reglas Buffett pasa (ROE >= 15% en 80% de los años y en el último; sin pérdidas
  en 5 años; deuda de largo plazo <= 3x utilidad; ganancias del dueño positivas en 80% de los años y en el
  último; acciones +5% o menos en 5 años). Un dato que falta cuenta como regla no cumplida.
  Valor conservador = flujo descontado de research_buffett.intrinsic (ganancias del dueño promedio 3 años,
  crecimiento de ventas 0-8%, tasa 10%, perpetuo 3%, menos deuda).
  COMPRAR:  pasa las 5 reglas y valor de mercado <= 75% del valor conservador (margen de seguridad >= 25%).
  VENDER:   pasa 2 reglas o menos, o valor de mercado >= 2 veces el valor conservador.
  MANTENER: todo lo demás (con valor conservador calculable o no).
  Meseta: margen de compra 15/25/35% y umbral de venta 1.5x/2x/3x.

Se compara cada grupo (pesos iguales, sin costos) contra el universo con datos y contra SPY.

Uso:  python research_labels.py [--years 11]
"""
from __future__ import annotations

import argparse
import datetime as dt
import json

import numpy as np
import requests

from qx import config as C
from qx.data_alpaca import Alpaca, last_completed_session
from research_buffett import (CACHE, FACTS_URL, TICKERS_URL, UA, UNIVERSE_N, all_assets, bars, download, history,
                              index_facts, intrinsic, load_fundamentals, log, matrix, norm_name, pit, shares_now, NY)


def quality(f: dict, day: str):
    """Cuenta las reglas 1-5 (igual que QX.buffett en calc.js). Devuelve (n, datos para valuar o None)."""
    ni_k, ni = history(f["ni"], day)
    if not ni_k or ni_k[-1] < str(int(day[:4]) - 2):        # sin 10-K reciente no se etiqueta
        return None, None
    eq = pit(f["eq"], day)
    n = 0
    yrs = [(k, v) for k, v in zip(ni_k, ni) if eq.get(k, 0) > 0]
    roe = [v / eq[k] for k, v in yrs]
    if len(yrs) >= 5 and np.mean(np.array(roe) >= 0.15) >= 0.8 and roe[-1] >= 0.15:
        n += 1
    if len(ni) >= 5 and min(ni[-5:]) > 0:
        n += 1
    ltd = pit(f["ltd"], day)
    debt = ltd.get(ni_k[-1], ltd[max(ltd)] if ltd else 0.0)
    if ni[-1] > 0 and debt <= 3 * ni[-1]:
        n += 1
    ocf, cap = pit(f["ocf"], day), pit(f["capex"], day)
    # capex que falta un año = sin dato (igual que la página desde el 2026-12-22), nunca cero
    oe = [ocf[k] - (cap[k] if k in cap else 0.0) for k in ni_k if k in ocf and (k in cap or not cap)]
    if len(oe) >= 5 and np.mean(np.array(oe) > 0) >= 0.8 and oe[-1] > 0:
        n += 1
    sh_k, sh = history(f["sh"], day, 6)
    if len(sh) >= 5 and sh[0] > 0 and sh[-1] / sh[0] <= 1.05:
        n += 1
    rev_k, rev = history(f["rev"], day, 6)
    g = 0.0
    if len(rev) >= 4 and rev[0] > 0 and rev[-1] > 0:
        g = (rev[-1] / rev[0]) ** (1 / (len(rev) - 1)) - 1
    info = {"oe": float(np.mean(oe[-3:])) if oe else 0.0, "g": float(np.clip(g, 0, 0.08)), "debt": float(debt)}
    return n, info


def label(q, ratio, buy_mos=0.25, sell_x=2.0):
    """ratio = valor de mercado / valor conservador (None si no se puede calcular)."""
    if q == 5 and ratio is not None and ratio <= 1 - buy_mos:
        return "C"
    if q <= 2 or (ratio is not None and ratio >= sell_x):
        return "V"
    return "M"


def quality_group(q):
    """Lectura QX (2026-12-22): calidad alta = 5 reglas, media = 3-4, baja = 0-2."""
    return "alta" if q == 5 else "media" if q >= 3 else "baja"


def price_group(ratio):
    """Precio contra el valor conservador: con descuento <= 0.75x, exigente >= 2x, razonable en medio."""
    if ratio is None:
        return None
    return "descuento" if ratio <= 0.75 else "exigente" if ratio >= 2.0 else "razonable"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--years", type=float, default=11)
    ap.add_argument("--top", type=int, default=15)          # no se usa; el workflow lo pasa a todos
    args = ap.parse_args()
    if args.years < 5:
        args.years = 11

    log("bajando companyfacts.zip de EDGAR (≈1 GB)…")
    zpath = download(FACTS_URL, f"{CACHE}/companyfacts.zip")
    tick = requests.get(TICKERS_URL, headers=UA, timeout=60).json()
    cik_by_ticker = {v["ticker"].upper().replace("-", "."): int(v["cik_str"]) for v in tick.values()}
    names = index_facts(zpath)
    by_name = {}
    for cik, nm in names.items():
        by_name.setdefault(norm_name(nm), set()).add(cik)

    a = Alpaca()
    now = dt.datetime.now(NY)
    today = now.date()
    cal = a.calendar(today - dt.timedelta(days=40), today + dt.timedelta(days=10))
    last = last_completed_session(cal, now)
    start = today - dt.timedelta(days=int(365 * args.years))
    assets = all_assets(a)
    syms = sorted(assets)
    mon = bars(a, syms, start, "1Month", "raw", chunk=200)
    months = sorted({t for r in mon.values() for t in r["t"]})
    M = matrix(mon, months, syms, "c") * matrix(mon, months, syms, "v")
    P = matrix(mon, months, syms, "c")
    M[~(P >= C.MIN_PRICE)] = np.nan
    top = int(UNIVERSE_N * 1.6)
    cand = set()
    for j in range(len(months)):
        col = np.where(np.isfinite(M[:, j]), M[:, j], -np.inf)
        cand.update(int(k) for k in np.argsort(-col)[:top] if np.isfinite(col[k]))
    cand = sorted(syms[k] for k in cand)
    cik = {}
    for s in cand:
        c = cik_by_ticker.get(s) if assets[s]["status"] == "active" else None
        if c and c in names:
            cik[s] = c
            continue
        hits = by_name.get(norm_name(assets[s]["name"]), set())
        if len(hits) == 1:
            cik[s] = next(iter(hits))
    fund = load_fundamentals(zpath, sorted(set(cik.values())))
    log(f"candidatas {len(cand):,}, con CIK {len(cik):,}, con fundamentales {len(fund):,}")

    S = sorted(set(cand) | {"SPY"})
    adj = bars(a, S, start, "1Day", "all")
    raw = bars(a, S, start, "1Day", "raw")
    dates = [t for t in adj["SPY"]["t"] if t <= last]
    dates_np = np.array(dates)
    row = {s: k for k, s in enumerate(S)}
    A = matrix(adj, dates, S, "c")
    Pr = matrix(raw, dates, S, "c")
    V = matrix(raw, dates, S, "v")
    reb = [k for k, d in enumerate(dates)
           if k >= 64 and d[5:7] in ("01", "04", "07", "10") and dates[k - 1][5:7] != d[5:7]]
    ends = reb[1:] + [len(dates) - 1]
    log(f"{len(reb)} trimestres ({dates[reb[0]]} a {dates[ends[-1]]})")
    dv = np.where(Pr >= C.MIN_PRICE, Pr * V, np.nan)
    stock_rows = np.array([row[s] for s in S if s != "SPY"])

    def hold(r, i, j):
        """Rendimiento de i a j con dividendos; si deja de cotizar, hasta su último precio."""
        seg = A[r, i:j + 1]
        if not np.isfinite(seg[0]) or seg[0] <= 0:
            return None
        fin = np.where(np.isfinite(seg))[0]
        x = seg[fin[-1]] / seg[0] - 1
        return float(x) if abs(x) < 20 else None

    BUY = (0.15, 0.25, 0.35)
    SELL = (1.5, 2.0, 3.0)
    rows = []          # (trimestre, fila, q, ratio, rendimiento)
    spy_q, uni_q, qdates = [], [], []
    for i, j in zip(reb, ends):
        day, sig = dates[i], i - 1
        win = dv[stock_rows, max(0, sig - 62):sig + 1]
        cnt = np.isfinite(win).sum(axis=1)
        with np.errstate(invalid="ignore"):
            avg = np.where(cnt >= 40, np.nanmean(win, axis=1), np.nan)
        avg = np.where(np.isfinite(Pr[stock_rows, sig]), avg, np.nan)
        order = np.argsort(-np.where(np.isfinite(avg), avg, -np.inf))
        uni = [int(stock_rows[k]) for k in order[:UNIVERSE_N] if np.isfinite(avg[k])]
        got = []
        for r in uni:
            f = fund.get(cik.get(S[r]))
            if not f:
                continue
            q, info = quality(f, day)
            if q is None:
                continue
            ret = hold(r, i, j)
            if ret is None:
                continue
            ratio = None
            sn = shares_now(f, day)
            if sn and info["oe"] > 0:
                shares, filed = sn
                jf = max(0, min(sig, int(np.searchsorted(dates_np, filed))))
                fa, fr, sa, sr = A[r, jf], Pr[r, jf], A[r, sig], Pr[r, sig]
                if all(np.isfinite([fa, fr, sa, sr])) and min(fa, fr, sa, sr) > 0:
                    mcap = shares / ((sa / sr) / (fa / fr)) * sr
                    iv = intrinsic(info)
                    ratio = mcap / iv if iv > 0 else None
            got.append((q, ratio, ret, r))
        qi = len(qdates)
        qdates.append(day)
        spy_q.append(hold(row["SPY"], i, j) or 0.0)
        uni_q.append(float(np.mean([g[2] for g in got])) if got else 0.0)
        rows += [(qi, r, q, ratio, ret) for q, ratio, ret, r in got]
        if qi % 8 == 0:
            n = {k: sum(1 for g in got if label(g[0], g[1]) == k) for k in "CMV"}
            log(f"  {day}: con etiqueta {len(got)} (C {n['C']}, M {n['M']}, V {n['V']})")

    nq = len(qdates)
    yrs_total = (dt.date.fromisoformat(dates[ends[-1]]) - dt.date.fromisoformat(qdates[0])).days / 365.25
    spy_q = np.array(spy_q); uni_q = np.array(uni_q)

    def group(buy_mos=0.25, sell_x=2.0, which=None, pred=None):
        g = np.full(nq, np.nan); cnt = np.zeros(nq)
        acc = {}
        for qi, r, q, ratio, ret in rows:
            lab = label(q, ratio, buy_mos, sell_x)
            if (which and lab == which) or (pred and pred(q, ratio)):
                acc.setdefault(qi, []).append(ret)
        for qi, v in acc.items():
            g[qi] = np.mean(v); cnt[qi] = len(v)
        filled = np.where(np.isfinite(g), g, uni_q)       # trimestre sin empresas: cuenta como el universo
        d = filled - uni_q
        hit = float(np.mean((g - spy_q)[np.isfinite(g)] > 0)) if np.isfinite(g).any() else None
        t = float(d.mean() / (d.std(ddof=1) / np.sqrt(nq))) if d.std(ddof=1) > 0 else 0.0
        ann = float(np.prod(1 + filled) ** (1 / yrs_total) - 1)
        return {"ann": round(ann, 4), "vsUni": round(float(d.mean() * 4), 4), "t": round(t, 2),
                "beatSpy": None if hit is None else round(hit, 2), "avgN": round(float(cnt.mean()), 1),
                "_q": filled}

    spy_ann = float(np.prod(1 + spy_q) ** (1 / yrs_total) - 1)
    uni_ann = float(np.prod(1 + uni_q) ** (1 / yrs_total) - 1)
    base = {k: group(which=k) for k in "CMV"}
    names_ = {"C": "Comprar", "M": "Mantener", "V": "Vender"}
    print(f"\n# Etiquetas Comprar / Mantener / Vender: {qdates[0]} a {dates[ends[-1]]} ({nq} trimestres)\n")
    print("Cada trimestre se etiqueta a las empresas del universo con 10-K reciente y se mide el rendimiento con "
          "dividendos hasta el siguiente trimestre, pesos iguales, sin costos.\n")
    print("| Grupo | Anual | Ventaja anual vs universo | t | Trimestres que le ganó a SPY | Empresas promedio |")
    print("|---|---|---|---|---|---|")
    for k in "CMV":
        g = base[k]
        print(f"| {names_[k]} | {g['ann']:+.1%} | {g['vsUni']:+.1%} | {g['t']:.2f} | "
              f"{'—' if g['beatSpy'] is None else format(g['beatSpy'], '.0%')} | {g['avgN']:.0f} |")
    print(f"| Universo con datos | {uni_ann:+.1%} | — | — | {np.mean(uni_q > spy_q):.0%} | — |")
    print(f"| SPY | {spy_ann:+.1%} | — | — | — | — |")

    print("\n## Meseta\n")
    print("| Variante | Anual | Ventaja vs universo | t |")
    print("|---|---|---|---|")
    for m in BUY:
        g = group(buy_mos=m, which="C")
        print(f"| Comprar con margen {m:.0%} | {g['ann']:+.1%} | {g['vsUni']:+.1%} | {g['t']:.2f} |")
    for x in SELL:
        g = group(sell_x=x, which="V")
        print(f"| Vender con umbral {x:g}x | {g['ann']:+.1%} | {g['vsUni']:+.1%} | {g['t']:.2f} |")
    qual = {k: group(pred=lambda q, ratio, k=k: quality_group(q) == k) for k in ("alta", "media", "baja")}
    price = {k: group(pred=lambda q, ratio, k=k: price_group(ratio) == k) for k in ("descuento", "razonable", "exigente")}
    print("\n## Lectura QX (desde 2026-12-22): calidad y precio por separado\n")
    print("| Grupo | Anual | Ventaja anual vs universo | t | Empresas promedio |")
    print("|---|---|---|---|---|")
    for k, g in [*(("Calidad " + k, v) for k, v in qual.items()), *(("Precio " + k, v) for k, v in price.items())]:
        print(f"| {k} | {g['ann']:+.1%} | {g['vsUni']:+.1%} | {g['t']:.2f} | {g['avgN']:.0f} |")
    gq = group(pred=lambda q, ratio: q <= 2)
    gp = group(pred=lambda q, ratio: q > 2 and ratio is not None and ratio >= 2.0)
    print(f"| Vender sólo por calidad (≤ 2 reglas) | {gq['ann']:+.1%} | {gq['vsUni']:+.1%} | {gq['t']:.2f} |")
    print(f"| Vender sólo por precio (≥ 2x, calidad 3+) | {gp['ann']:+.1%} | {gp['vsUni']:+.1%} | {gp['t']:.2f} |")

    years = sorted({d[:4] for d in qdates})
    print("\n## Por año (trimestres que empiezan en ese año)\n")
    print("| Grupo | " + " | ".join(years) + " |")
    print("|---|" + "---|" * len(years))
    by_year = {}
    for k, lbl, q in [("C", "Comprar", base["C"]["_q"]), ("M", "Mantener", base["M"]["_q"]),
                      ("V", "Vender", base["V"]["_q"]), ("U", "Universo", uni_q), ("SPY", "SPY", spy_q)]:
        cells = {y: float(np.prod(1 + np.array([x for x, d in zip(q, qdates) if d[:4] == y])) - 1) for y in years}
        by_year[k] = {y: round(v, 4) for y, v in cells.items()}
        print(f"| {lbl} | " + " | ".join(f"{cells[y]:+.1%}" for y in years) + " |")

    cut = (today - dt.timedelta(days=365 * 3)).isoformat()
    k3 = [i for i, d in enumerate(qdates) if d >= cut]
    last3 = {k: round(float(np.prod(1 + base[k]["_q"][k3]) - 1), 4) for k in "CMV"}
    last3["U"] = round(float(np.prod(1 + uni_q[k3]) - 1), 4)
    last3["SPY"] = round(float(np.prod(1 + spy_q[k3]) - 1), 4)
    print(f"\n## Últimos 3 años ({qdates[k3[0]]} en adelante, acumulado)\n")
    print(" · ".join(f"{k} {v:+.1%}" for k, v in last3.items()))
    print("\nNotas: sin costos ni impuestos; bancos y aseguradoras sí entran aquí (en la página no llevan etiqueta). "
          "La deuda del valor conservador es la de largo plazo (en la página, deuda neta). Nada de esto es asesoría.")
    out = {"asOf": dates[ends[-1]], "from": qdates[0], "to": dates[ends[-1]], "quarters": nq,
           "rule": "Comprar: 5/5 calidad y margen >= 25%; Vender: <= 2/5 o precio >= 2x valor conservador; Mantener: resto",
           "groups": {k: {kk: vv for kk, vv in base[k].items() if kk != "_q"} for k in "CMV"},
           "universe": {"ann": round(uni_ann, 4)}, "spy": {"ann": round(spy_ann, 4)},
           "byYear": by_year, "last3": last3, "last3From": qdates[k3[0]],
           "quality": {k: {kk: vv for kk, vv in g.items() if kk != "_q"} for k, g in qual.items()},
           "price": {k: {kk: vv for kk, vv in g.items() if kk != "_q"} for k, g in price.items()}}
    print("\nLABELS_JSON " + json.dumps(out, ensure_ascii=False))


if __name__ == "__main__":
    main()
