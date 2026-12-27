"""Investigación: satélite de ALTO CRECIMIENTO con fundamentos para los perfiles crecimiento y agresivo.

Pregunta de Javier (2026-12-27): ofrecer empresas «tipo NVDA hace 5 años» con sustento de crecimiento, aceptando
más riesgo. La canasta de noviembre (research_growth.py) perdió contra SPY; su diseño vendía a los ganadores cada
trimestre (mismo peso). Esta prueba cambia eso y suma confirmación del mercado (momentum).

Misma base honesta que research_buffett.py / research_growth.py (se reusan sus funciones):
- Fundamentales point-in-time de SEC EDGAR (sólo 10-K publicados ANTES de cada fecha).
- Universo de cada fecha: las 1,000 acciones con más dólares negociados (incluye deslistadas), precio >= $5.
- Precios Alpaca SIP desde 2016 con dividendos; costo 0.10% por peso que cambia de manos.

REGLAS FIJADAS ANTES DE VER RESULTADOS (2026-12-27). No se ajustan después:
  Entrar (todas):
  1. Ventas: crecimiento anual compuesto de 3 años >= 15% y el último año >= 10%.
  2. Margen bruto del último año >= 40% (negocio que escala). Sin dato de margen bruto: no entra.
  3. Flujo libre (operativo - capex) > 0 el último año, o mejor que el año anterior (va camino a positivo).
  4. Dilución: acciones diluidas +15% o menos en 3 años.
  5. Momentum: rendimiento de 12 meses sin el último mes > 0 y en el tercio más alto del universo.
  6. 10-K reciente (del año pasado o antepasado).
  Orden: suma de lugares (percentil) en crecimiento de ventas de 3 años y en momentum; se toman las mejores.
  Mantener: mientras pase 1-4 y momentum > 0. Sale sólo si falla dos trimestres seguidos (o deja de cotizar).

  Versiones (todas con revisión trimestral):
  A. «Dejar correr» (principal): 12 lugares. Lo que se vende y lo que está en SPY se reparte en partes iguales entre
     las nuevas que entran hasta llenar 12. No se recorta a los ganadores, salvo que uno pase de 25% del satélite
     (lo de más va a SPY).
  B. «Mismo peso» (control, como en noviembre): las mismas reglas de entrada, 12 empresas, mismo peso cada trimestre.
  C. «Dejar correr con precio»: A, y además no entra nada con valor de mercado > 15 veces sus ventas.
  Meseta de A: 8 / 12 / 20 lugares.
  Mezclas: agresivo = 75% SPY + 25% A; crecimiento = 85% SPY + 15% A (pesos constantes), contra SPY solo.

Se compara contra SPY, QQQ (Nasdaq 100), VUG y la canasta de noviembre (G15, mismo código que research_growth.py).
También: ¿cuándo entró NVDA? y el récord de cada compra de A (cuántas ganaron, cuántas perdieron más de 50%).

Uso:  python research_highgrowth.py [--years 11]
"""
from __future__ import annotations

import argparse
import datetime as dt
import json

import numpy as np
import requests

import research_buffett as RB
from qx import config as C
from qx.data_alpaca import Alpaca, last_completed_session
from research_buffett import (CACHE, FACTS_URL, TICKERS_URL, UA, UNIVERSE_N, all_assets, bars, boot_alpha, download,
                              history, index_facts, log, matrix, norm_name, ols, pit, shares_now, simulate, stats, NY)
from research_growth import evaluate as evaluate_g15

# margen bruto: hacen falta dos conceptos más (se agregan antes de leer EDGAR)
RB.CONCEPTS["gp"] = ["GrossProfit"]
RB.CONCEPTS["cogs"] = ["CostOfRevenue", "CostOfGoodsAndServicesSold", "CostOfGoodsSold", "CostOfServices"]

BENCH = ("SPY", "QQQ", "VUG")
CAP = 0.25          # máximo de una empresa dentro del satélite (versiones A y C)
COST = RB.COST


def cagr(a, b, n):
    return (b / a) ** (1 / n) - 1 if a > 0 and b > 0 and n > 0 else None


def fundamentals_ok(f: dict, day: str):
    """Reglas 1-4 y 6. Devuelve (pasa, datos)."""
    rev_k, rev = history(f["rev"], day, 4)
    if len(rev) < 4 or rev_k[-1] < str(int(day[:4]) - 2) or int(rev_k[-1]) - int(rev_k[0]) != 3:
        return False, None
    fy = rev_k[-1]
    g3, g1 = cagr(rev[0], rev[-1], 3), cagr(rev[-2], rev[-1], 1)
    if g3 is None or g1 is None or g3 < 0.15 or g1 < 0.10:
        return False, None
    gp, cogs = pit(f.get("gp", []), day), pit(f.get("cogs", []), day)
    if fy in gp:
        gm = gp[fy] / rev[-1]
    elif fy in cogs:
        gm = 1 - cogs[fy] / rev[-1]
    else:
        return False, None
    if gm < 0.40:
        return False, None
    ocf, cap = pit(f["ocf"], day), pit(f["capex"], day)
    if fy not in ocf:
        return False, None
    fcf = ocf[fy] - cap.get(fy, 0.0)
    py = str(int(fy) - 1)
    fcf0 = ocf[py] - cap.get(py, 0.0) if py in ocf else None
    if not (fcf > 0 or (fcf0 is not None and fcf > fcf0)):
        return False, None
    sh = pit(f["sh"], day)
    y0 = str(int(fy) - 3)
    if not (sh.get(fy, 0) > 0 and sh.get(y0, 0) > 0) or sh[fy] / sh[y0] > 1.15:
        return False, None
    return True, {"g3": g3, "gm": gm, "fcf": fcf, "rev": rev[-1], "fy": fy}


def simulate_hold(R, decisions, reb_idx, spy_row, cost=COST, cap=CAP):
    """«Dejar correr». decisions[j] = (vender: set de filas, entrar: lista de filas en orden) al cierre de reb_idx[j].
    Devuelve rendimiento diario, rotación y los pesos al final."""
    T = R.shape[1]
    out = np.zeros(T)
    w = {}
    turnover = []
    for j, i0 in enumerate(reb_idx):
        i1 = reb_idx[j + 1] if j + 1 < len(reb_idx) else T - 1
        sell, new = decisions[j]
        tgt = {k: v for k, v in w.items() if k not in sell and k != spy_row}
        free = 1.0 - sum(tgt.values())
        if new:
            for r in new:
                tgt[r] = tgt.get(r, 0) + free / len(new)
            free = 0.0
        over = 0.0
        for k in list(tgt):
            if tgt[k] > cap:
                over += tgt[k] - cap
                tgt[k] = cap
        free += over
        if free > 1e-12:
            tgt[spy_row] = free
        keys = set(tgt) | set(w)
        to = sum(abs(tgt.get(k, 0) - w.get(k, 0)) for k in keys)
        turnover.append(to)
        out[i0] -= cost * to
        w = dict(tgt)
        for t in range(i0 + 1, i1 + 1):
            tot, nw = 0.0, {}
            for k, wk in w.items():
                x = R[k, t]
                x = 0.0 if not np.isfinite(x) else x
                tot += wk * x
                nw[k] = wk * (1 + x)
            s = sum(nw.values()) or 1.0
            out[t] += tot
            w = {k: v / s for k, v in nw.items()}
    return out, turnover, w


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--years", type=float, default=11)
    args = ap.parse_args()
    if args.years <= 0:
        args.years = 11
    rng = np.random.default_rng(7)

    log("bajando companyfacts.zip de EDGAR (≈1 GB)…")
    zpath = download(FACTS_URL, f"{CACHE}/companyfacts.zip")
    tick = requests.get(TICKERS_URL, headers=UA, timeout=60).json()
    cik_by_ticker = {v["ticker"].upper().replace("-", "."): int(v["cik_str"]) for v in tick.values()}
    names = index_facts(zpath)
    by_name = {}
    for cik, nm in names.items():
        by_name.setdefault(norm_name(nm), set()).add(cik)
    log(f"EDGAR: {len(names):,} empresas con XBRL")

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
    fund = RB.load_fundamentals(zpath, sorted(set(cik.values())))
    log(f"candidatas {len(cand):,}, con CIK {len(cik):,}, con fundamentales {len(fund):,}")

    S = sorted(set(cand) | set(BENCH))
    adj = bars(a, S, start, "1Day", "all")
    raw = bars(a, S, start, "1Day", "raw")
    dates = [t for t in adj["SPY"]["t"] if t <= last]
    row = {s: k for k, s in enumerate(S)}
    dates_np = np.array(dates)
    A = matrix(adj, dates, S, "c")
    Pr = matrix(raw, dates, S, "c")
    V = matrix(raw, dates, S, "v")
    with np.errstate(invalid="ignore", divide="ignore"):
        R = A[:, 1:] / A[:, :-1] - 1
    R = np.concatenate([np.full((len(S), 1), np.nan), R], axis=1)
    R[~np.isfinite(R)] = np.nan
    R[np.abs(R) > 1.5] = np.nan

    # momentum 12-1 necesita un año de precios: el primer rebalanceo es ~un año después del inicio
    reb = [k for k, d in enumerate(dates) if k >= 253 and d[5:7] in ("01", "04", "07", "10") and dates[k - 1][5:7] != d[5:7]]
    log(f"{len(reb)} rebalanceos ({dates[reb[0]]} a {dates[reb[-1]]})")
    dv = np.where(Pr >= C.MIN_PRICE, Pr * V, np.nan)
    stock_rows = np.array([row[s] for s in S if s not in BENCH])
    spy_row = row["SPY"]

    def mcap_of(f, r, day, sig):
        sn = shares_now(f, day)
        if not sn:
            return None
        shares, filed = sn
        jf = max(0, min(sig, int(np.searchsorted(dates_np, filed))))
        fa, fr, sa, sr = A[r, jf], Pr[r, jf], A[r, sig], Pr[r, sig]
        if not all(np.isfinite([fa, fr, sa, sr])) or min(fa, fr, sa, sr) <= 0:
            return None
        return shares / ((sa / sr) / (fa / fr)) * sr

    def screen(i, include_today=False):
        """Universo, quién pasa la entrada (ordenado) y qué filas pasan «mantener», al cierre del día i."""
        day, sig = dates[i] + ("~" if include_today else ""), i if include_today else i - 1
        win = dv[stock_rows, max(0, sig - 62):sig + 1]
        cnt = np.isfinite(win).sum(axis=1)
        with np.errstate(invalid="ignore"):
            avg = np.where(cnt >= 40, np.nanmean(win, axis=1), np.nan)
        avg = np.where(np.isfinite(Pr[stock_rows, sig]), avg, np.nan)
        order = np.argsort(-np.where(np.isfinite(avg), avg, -np.inf))
        uni = [int(stock_rows[k]) for k in order[:UNIVERSE_N] if np.isfinite(avg[k])]
        with np.errstate(invalid="ignore", divide="ignore"):
            mom = A[:, sig - 21] / A[:, sig - 252] - 1
        mu = np.array([mom[r] for r in uni if np.isfinite(mom[r])])
        cut = np.quantile(mu, 2 / 3) if len(mu) else np.inf
        info, keep_ok, g15 = {}, set(), []
        for r in uni:
            c = cik.get(S[r])
            if c not in fund:
                continue
            f = fund[c]
            p, d = fundamentals_ok(f, day)
            if p and np.isfinite(mom[r]) and mom[r] > 0:
                keep_ok.add(r)
                d["mom"] = float(mom[r])
                d["ps"] = None
                mc = mcap_of(f, r, day, sig)
                if mc:
                    d["ps"] = mc / d["rev"]
                    d["mcap"] = mc
                if mom[r] >= cut:
                    info[r] = d
            pg, ig = evaluate_g15(f, day, 0.15)
            if pg:
                g15.append((-ig["g3"], r))
        ent = list(info)
        if ent:
            gr = {r: k for k, r in enumerate(sorted(ent, key=lambda r: info[r]["g3"]))}
            mr = {r: k for k, r in enumerate(sorted(ent, key=lambda r: info[r]["mom"]))}
            ent.sort(key=lambda r: -(gr[r] + mr[r]))
        g15.sort()
        return uni, ent, info, keep_ok, [r for _, r in g15[:15]]

    VARS = {"A8": (8, False, True), "A12": (12, False, True), "A20": (20, False, True), "C12": (12, True, True)}
    held = {k: {} for k in VARS}          # fila -> fallas seguidas
    dec = {k: [] for k in VARS}
    entries = []                          # (entrada, salida, fila) de A12
    open_A = {}
    pB, pG15, pEW, pEnt = [], [], [], []
    for j, i in enumerate(reb):
        uni, ent, info, keep_ok, g15 = screen(i)
        pEW.append(uni)
        pB.append(ent[:12])
        pEnt.append(set(ent))
        pG15.append(g15)
        for k, (n, price_rule, _) in VARS.items():
            H = held[k]
            sell = set()
            for r in list(H):
                H[r] = 0 if r in keep_ok else H[r] + 1
                if H[r] >= 2 or not np.isfinite(Pr[r, i - 1]):
                    sell.add(r)
                    del H[r]
            pool = [r for r in ent if r not in H and (not price_rule or (info[r]["ps"] is not None and info[r]["ps"] <= 15))]
            new = pool[:max(0, n - len(H))]
            for r in new:
                H[r] = 0
            dec[k].append((sell, new))
            if k == "A12":
                for r in sell:
                    entries.append((open_A.pop(r), i, r))
                for r in new:
                    open_A[r] = i
        if j % 4 == 0:
            log(f"  {dates[i]}: universo {len(uni)}, entran {len(ent)}, A12 tiene {' '.join(S[r] for r in held['A12'])}")
    for r, i0 in open_A.items():
        entries.append((i0, len(dates) - 1, r))

    t0 = reb[0]
    series, weights_end = {}, {}
    for k in VARS:
        r_, to, wend = simulate_hold(R, dec[k], reb, spy_row)
        series[k] = (r_[t0 + 1:], to)
        weights_end[k] = wend
    r_, to = simulate(R, pB, reb, spy_row, 12)
    series["B12"] = (r_[t0 + 1:], to)
    r_, to = simulate(R, pG15, reb, spy_row, 15)
    series["G15"] = (r_[t0 + 1:], to)
    r_, to = simulate(R, pEW, reb, spy_row, UNIVERSE_N)
    series["EW"] = (r_[t0 + 1:], to)
    for b in BENCH:
        series[b] = (np.nan_to_num(R[row[b], t0 + 1:]), [0.0])
    spy, qqq = series["SPY"][0], series["QQQ"][0]
    series["MIX_AGR"] = (0.75 * spy + 0.25 * series["A12"][0], [0.0])
    series["MIX_CRE"] = (0.85 * spy + 0.15 * series["A12"][0], [0.0])
    D = dates[t0 + 1:]
    label = {"A8": "A. Dejar correr, 8 lugares", "A12": "A. Dejar correr, 12 lugares (principal)",
             "A20": "A. Dejar correr, 20 lugares", "C12": "C. Dejar correr + precio ≤ 15× ventas",
             "B12": "B. Mismo peso cada trimestre (control)", "G15": "Canasta de noviembre (G15)",
             "EW": f"Universo ({UNIVERSE_N}) pesos iguales", "SPY": "SPY (S&P 500)", "QQQ": "QQQ (Nasdaq 100)",
             "VUG": "VUG (Vanguard Growth)", "MIX_AGR": "Agresivo: 75% SPY + 25% A", "MIX_CRE": "Crecimiento: 85% SPY + 15% A"}

    print(f"\n# Satélite de alto crecimiento: {D[0]} a {D[-1]} ({len(D)} sesiones, {len(reb)} revisiones trimestrales)\n")
    print("Reglas fijadas antes de correr (ver encabezado del script). Universo point-in-time, costo 0.10% por peso que cambia.\n")
    print("| Versión | Acumulado | Anual | Volatilidad | Sharpe | Peor caída | Beta | Alfa vs SPY (IC 95%) | Prob. alfa > 0 | vs SPY | vs QQQ | Rotación anual |")
    print("|---|---|---|---|---|---|---|---|---|---|---|---|")
    for k, (r, to) in series.items():
        s = stats(r)
        a_, b_ = ols(r, spy)
        if k == "SPY":
            print(f"| {label[k]} | {s['cum']:+.1%} | {s['ann']:+.1%} | {s['vol']:.1%} | {s['sharpe']:.2f} | {s['dd']:.1%} | 1.00 | — | — | — | {(r.mean() - qqq.mean()) * 252:+.1%} | — |")
            continue
        (al, ah, ap_), _ = boot_alpha(r, spy, rng)
        print(f"| {label[k]} | {s['cum']:+.1%} | {s['ann']:+.1%} | {s['vol']:.1%} | {s['sharpe']:.2f} | {s['dd']:.1%} | {b_:.2f} | "
              f"{a_ * 252:+.1%} ({al:+.1%} a {ah:+.1%}) | {ap_:.0%} | {(r.mean() - spy.mean()) * 252:+.1%} | "
              f"{(r.mean() - qqq.mean()) * 252:+.1%} | {np.sum(to) / (len(D) / 252):.0%} |")

    years = sorted({d[:4] for d in D})
    print("\n## Por año\n")
    print("| Versión | " + " | ".join(years) + " |")
    print("|---|" + "---|" * len(years))
    for k, (r, _) in series.items():
        cells = []
        for y in years:
            rr = np.array([x for x, d in zip(r, D) if d[:4] == y])
            cells.append(f"{np.prod(1 + rr) - 1:+.1%}" if len(rr) else "—")
        print(f"| {label[k]} | " + " | ".join(cells) + " |")

    cut3 = next(j for j, d in enumerate(D) if d >= (today - dt.timedelta(days=365 * 3)).isoformat())
    print(f"\n## Últimos 3 años ({D[cut3]} a {D[-1]})\n")
    print("| Versión | Acumulado | Sharpe | Peor caída |")
    print("|---|---|---|---|")
    for k, (r, _) in series.items():
        s = stats(r[cut3:])
        print(f"| {label[k]} | {s['cum']:+.1%} | {s['sharpe']:.2f} | {s['dd']:.1%} |")

    # ---------- récord de cada compra de A12
    rec = []
    for i0, i1, r in entries:
        x = np.nan_to_num(R[r, i0 + 1:i1 + 1])
        sp = np.nan_to_num(R[spy_row, i0 + 1:i1 + 1])
        rec.append((S[r], dates[i0], dates[i1], float(np.prod(1 + x) - 1), float(np.prod(1 + sp) - 1)))
    n = len(rec)
    beat = sum(1 for x in rec if x[3] > x[4])
    lost = sum(1 for x in rec if x[3] < 0)
    half = sum(1 for x in rec if x[3] <= -0.5)
    dbl = sum(1 for x in rec if x[3] >= 1.0)
    print(f"\n## Récord de cada compra (versión A, 12 lugares)\n")
    print(f"{n} compras: {beat} le ganaron al S&P 500 en su periodo ({beat / max(n, 1):.0%}), {lost} perdieron dinero, "
          f"{half} perdieron 50% o más y {dbl} duplicaron o más.\n")
    rec.sort(key=lambda x: -x[3])
    print("| Empresa | Entró | Salió | Rendimiento | S&P mismo periodo |")
    print("|---|---|---|---|---|")
    for x in rec[:10] + [None] + rec[-10:]:
        if x is None:
            print("| … | | | | |")
            continue
        print(f"| {x[0]} | {x[1]} | {x[2][:10] if x[2] != dates[-1] else 'sigue'} | {x[3]:+.0%} | {x[4]:+.0%} |")
    nv = [x for x in rec if x[0] == "NVDA"]
    print("\n## ¿Cuándo habría entrado NVDA?\n")
    if nv:
        for x in nv:
            print(f"- Entró {x[1]}, salió {x[2] if x[2] != dates[-1] else '(sigue)'}: {x[3]:+.0%} (S&P {x[4]:+.0%}).")
    else:
        print("- Nunca entró con estas reglas.")
    with_nv = [dates[i] for j, i in enumerate(reb) if row.get("NVDA") in pEnt[j]]
    print(f"- Pasaba las reglas de entrada en {len(with_nv)} de {len(reb)} revisiones"
          + (f" (primera {with_nv[0]})." if with_nv else "."))

    # ---------- lo que tendría hoy y lo que pasa hoy
    uni, ent, info, keep_ok, _ = screen(len(dates) - 1, include_today=True)
    wA = weights_end["A12"]
    hold = sorted(((S[r], v) for r, v in wA.items() if r != spy_row), key=lambda x: -x[1])
    print(f"\n## Versión A hoy ({dates[-1]})\n")
    print("Pesos dentro del satélite: " + ", ".join(f"{s} {v:.0%}" for s, v in hold) + (f", SPY {wA.get(spy_row, 0):.0%}" if wA.get(spy_row) else ""))
    print("\nPasan hoy las reglas de entrada (orden): " + " ".join(S[r] for r in ent[:20]))
    out = {"asOf": dates[-1], "from": D[0], "to": D[-1],
           "hold": [{"symbol": s, "w": round(v, 4), "name": assets.get(s, {}).get("name", "")} for s, v in hold],
           "spyW": round(wA.get(spy_row, 0), 4),
           "today": [{"symbol": S[r], "name": assets.get(S[r], {}).get("name", ""), "revG3": round(info[r]["g3"], 4),
                      "gm": round(info[r]["gm"], 4), "mom": round(info[r]["mom"], 4),
                      "ps": round(info[r]["ps"], 1) if info[r]["ps"] else None} for r in ent[:20]],
           "record": {"buys": n, "beatSpy": beat, "lost": lost, "lostHalf": half, "doubled": dbl},
           "byYear": {k: {y: round(float(np.prod(1 + np.array([x for x, d in zip(series[k][0], D) if d[:4] == y])) - 1), 4)
                          for y in years} for k in ("A12", "SPY", "QQQ")},
           "nvda": [{"in": x[1], "out": None if x[2] == dates[-1] else x[2], "r": round(x[3], 2), "spy": round(x[4], 2)} for x in nv],
           "rules": "Ventas +15% al año (3 años) y +10% el último; margen bruto de 40% o más; flujo libre positivo o mejorando; "
                    "acciones +15% o menos en 3 años; precio subiendo en 12 meses (tercio más alto del mercado).",
           "backtest": {k: {kk: round(vv, 4) for kk, vv in stats(series[k][0]).items()} for k in ("A12", "B12", "C12", "G15", "SPY", "QQQ", "MIX_AGR", "MIX_CRE")}}
    with open("highgrowth.json", "w") as fh:
        json.dump(out, fh, ensure_ascii=False, indent=1)
    print("\nHG_JSON " + json.dumps(out, ensure_ascii=False))
    print("\nNotas: reglas fijadas antes de correr; la meseta (8/12/20 lugares) muestra si el resultado depende del número. "
          "Alpaca no tiene precios antes de 2016, así que la prueba empieza en 2017 (hace falta un año para el momentum). "
          "Nada de esto es asesoría financiera.")


if __name__ == "__main__":
    main()
