"""Prueba de punta a punta con un Alpaca falso, SQLite local y sin Telegram."""
import datetime as dt
import math
import random
import sys
from pathlib import Path
from zoneinfo import ZoneInfo

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

import numpy as np
import daily
from qx import engine as E
from qx.store import LocalStore
from qx.sp500 import SP500

NY = ZoneInfo("America/New_York")


def sessions(end: dt.date, n: int):
    out, d = [], end
    while len(out) < n:
        if d.weekday() < 5:
            out.append(d.isoformat())
        d -= dt.timedelta(days=1)
    return out[::-1]


class FakeAlpaca:
    """Mercado sintético: SPY, ~60 del S&P y ~40 de fuera, incluidas centavos y un salto de +60%."""
    def __init__(self, last: dt.date, seed=7):
        R = random.Random(seed)
        self.days = sessions(last, 300)
        self.syms = ["SPY", "QQQ", "IWM", "DIA"] + sorted(SP500)[:60] + [f"X{k:02d}" for k in range(40)]
        self.data = {}
        mkt = [R.gauss(0.0004, 0.009) for _ in self.days]
        for s in self.syms:
            p = 2 + R.random() * 8 if s.startswith("X0") else 20 + R.random() * 300
            vol, base = 0.01 + R.random() * 0.03, (1 + R.random() * 20) * 1e6
            r = {"t": [], "o": [], "h": [], "l": [], "c": [], "v": []}
            for i, d in enumerate(self.days):
                ret = mkt[i] + (0 if s == "SPY" else R.gauss(0, vol))
                if s == "X15" and i == len(self.days) - 1:
                    ret = 0.6
                o = p * (1 + R.gauss(0, vol / 3)); c = p * (1 + ret)
                r["t"].append(d); r["o"].append(o); r["c"].append(c)
                r["h"].append(max(o, c) * (1 + abs(R.gauss(0, vol / 2)))); r["l"].append(min(o, c) * (1 - abs(R.gauss(0, vol / 2))))
                r["v"].append(base * (1 + abs(ret) * 20)); p = c
            self.data[s] = r
        self.calls = 0
        # titulares sintéticos: buenas y malas noticias por acción, macro diaria y aranceles creciendo al final
        self.news, nid = [], 0
        for i, d in enumerate(self.days[-40:]):
            for k, sy in enumerate(self.syms[4:30]):
                if (i + k) % 3 == 0:
                    good = (i + k) % 2 == 0
                    nid += 1
                    self.news.append({"id": nid, "created_at": f"{d}T14:{k:02d}:00Z", "symbols": [sy], "source": "benzinga",
                                      "headline": f"{sy} {'beats estimates, raises guidance' if good else 'misses, cuts outlook'}"})
            nid += 1
            self.news.append({"id": nid, "created_at": f"{d}T15:00:00Z", "symbols": [], "source": "benzinga",
                              "headline": "Fed holds rates steady as inflation cools"})
            for j in range(6 if i >= 35 else (1 if i % 4 == 0 else 0)):
                nid += 1
                self.news.append({"id": nid, "created_at": f"{d}T16:{j:02d}:00Z", "symbols": ["SPY"], "source": "benzinga",
                                  "headline": f"New tariff threat weighs on stocks ({j})"})
        # titular después del corte de las 17:30 de NY: cuenta para la sesión siguiente
        self.news.append({"id": nid + 1, "created_at": f"{self.days[-1]}T23:30:00Z", "symbols": [self.syms[4]],
                          "source": "benzinga", "headline": "late headline"})

    def _get(self, url, params=None):
        assert url.endswith("/v1beta1/news"), url
        lo, hi = params["start"].replace("Z", ""), params["end"].replace("Z", "")
        return {"news": [n for n in self.news if lo <= n["created_at"].replace("Z", "") <= hi], "next_page_token": None}

    def calendar(self, start, end):
        out, d = [], start
        while d <= end:
            if d.weekday() < 5:
                out.append({"date": d.isoformat(), "close": "16:00"})
            d += dt.timedelta(days=1)
        return out

    def assets(self):
        return [{"symbol": s, "name": s + " Inc", "exchange": "NASDAQ"} for s in self.syms if s not in ("SPY", "QQQ", "IWM", "DIA")]

    def daily_bars(self, symbols, start, chunk=50):
        self.calls += 1
        out = {}
        for s in symbols:
            r = self.data.get(s)
            if not r:
                continue
            k0 = next((k for k, t in enumerate(r["t"]) if t >= start.isoformat()), len(r["t"]))
            out[s] = {k: v[k0:] for k, v in r.items()}
        return out


def test_end_to_end():
    last = dt.date(2026, 10, 21)
    fa = FakeAlpaca(last)
    st = LocalStore()
    sent = []
    now = dt.datetime(2026, 10, 21, 17, 0, tzinfo=NY)
    out = daily.run(fa, st, now_et=now, send=sent.append)
    f, picks = out["forecast"], out["picks"]
    assert f["signal_date"] == "2026-10-21" and f["for_session"] == "2026-10-22"
    assert len(picks) == 10
    assert sum(1 for p in picks if not p["sp500"]) <= 3, "máximo 3 fuera del S&P"
    assert all(p["symbol"] != "X15" for p in picks), "descarta el salto de +60%"
    assert all(p["max_entry"] > p["close"] > p["stop"] and p["target"] > p["close"] for p in picks)
    assert sent and "QX" in sent[0]
    sw = out["swing"]
    assert sw["error"] is None, sw["error"]
    assert len(sw["picks"]) == 10 and sum(1 for p in sw["picks"] if not p["sp500"]) <= 3
    assert all(p["sell_session"] == "2026-10-28" for p in sw["picks"])
    assert "Swing 5 días" in sent[0]
    nw = out["news"]
    assert "error" not in nw, nw
    assert nw["day"]["d"] == "2026-10-21" and nw["fetched"] >= 20
    assert nw["day"]["headlines"]["movers"] and nw["day"]["headlines"]["macro"]
    assert nw["trends"]["themes"][0]["theme"] == "Aranceles y comercio", nw["trends"]["themes"]
    assert "Noticias del día" in sent[0] and "Temas en aumento" in sent[0]
    assert all(r["d"] <= "2026-10-21" for r in st.select("news_daily")), "el titular tardío no cuenta para hoy"
    # mismo día otra vez: no duplica
    assert daily.run(fa, st, now_et=now, send=sent.append) is None
    # rehacer a la fuerza no deja restos de la lista anterior
    st.upsert("swing_picks", [{**sw["picks"][0], "symbol": "VIEJA"}])
    daily.run(fa, st, now_et=now, send=sent.append, force=True)
    assert len(st.select("swing_picks", {"signal_date": "eq.2026-10-21"})) == 10

    # día siguiente: califica la lista anterior y genera otra
    fa2 = FakeAlpaca(dt.date(2026, 10, 22))
    for s in fa.data:                 # el pasado no cambia; sólo se agrega el 22
        for k in fa.data[s]:
            fa2.data[s][k] = fa.data[s][k] + fa2.data[s][k][-1:]
    first = [p["symbol"] for p in sw["picks"]]
    st.upsert("earnings", [{"symbol": s, "report_date": "2026-10-27", "time": "post-market"} for s in first]
              + [{"symbol": "X01", "report_date": "2026-11-20", "time": None}])
    out2 = daily.run(fa2, st, now_et=dt.datetime(2026, 10, 22, 17, 0, tzinfo=NY), send=sent.append)
    sw2 = out2["swing"]
    assert not set(first) & {p["symbol"] for p in sw2["picks"]}, "no compra las que reportan durante los 5 días"
    assert len(sw2["picks"]) == 10 and sw2["earn_skipped"] and all("10-27" in x for x in sw2["earn_skipped"])
    assert "Fuera por reporte" in sent[-1]
    assert out2["news"]["fetched"] == 1, "el día siguiente sólo baja la sesión nueva"
    y = out2["yesterday"]
    assert y and y["session"] == "2026-10-22"
    assert y["model_ret"] is not None and math.isfinite(y["model_ret"])
    oc = st.select("outcomes", {"signal_date": "eq.2026-10-21"})
    assert len(oc) == 10 and all(o["flag"] in ("OK", "STOP", "TARGET", "SKIPPED") for o in oc)
    assert out2["cum"]["n"] == 1
    assert "Ayer" in sent[-1]
    y5 = out2["swing"]["yesterday"]
    assert out2["swing"]["error"] is None and y5 and y5["session"] == "2026-10-22" and y5["cohorts"] == 1
    assert len(st.select("swing_picks")) == 20
    # se guardan los puntajes de todo el universo y los datos de cada corrida
    sc = st.select("swing_scores", {"signal_date": "eq.2026-10-22"})
    assert len(sc) > 50 and sum(1 for x in sc if x["in_list"]) == 10
    assert {str(r["signal_date"]) for r in st.select("swing_runs")} == {"2026-10-21", "2026-10-22"}

    # alertas del 23 durante la sesión
    import intraday
    fa3 = FakeAlpaca(dt.date(2026, 10, 23))
    for s in fa2.data:
        for k in fa2.data[s]:
            fa3.data[s][k] = fa2.data[s][k] + fa3.data[s][k][-1:]
    p22 = st.select("swing_picks", {"signal_date": "eq.2026-10-22"})
    p21 = st.select("swing_picks", {"signal_date": "eq.2026-10-21"})
    nb, dr = p22[0], p21[0]
    fa3.data[nb["symbol"]]["o"][-1] = nb["max_entry"] * 1.05            # abre arriba del límite
    e = fa3.data[dr["symbol"]]["o"][-2]                                  # compra del 22
    fa3.data[dr["symbol"]]["c"][-1] = e - 3 * dr["atr"]                  # cae 3 ATR
    st.upsert("swing_picks", [{**p21[1], "sell_session": "2026-10-23"}])
    got = []
    al = intraday.run(fa3, st, now_et=dt.datetime(2026, 10, 23, 15, 30, tzinfo=NY), send=got.append)
    kinds = {(x["symbol"], x["kind"]) for x in al}
    assert (nb["symbol"], "no_buy") in kinds and (dr["symbol"], "drop") in kinds and ("2026-10-21", "sell") in kinds, kinds
    assert got and "No la compres" in got[0]
    assert intraday.run(fa3, st, now_et=dt.datetime(2026, 10, 23, 15, 45, tzinfo=NY), send=got.append) == []   # no repite
    assert intraday.run(fa3, st, now_et=dt.datetime(2026, 10, 23, 9, 35, tzinfo=NY), send=got.append) is None  # antes de la barra
    assert intraday.run(fa3, st, now_et=dt.datetime(2026, 10, 24, 12, 0, tzinfo=NY), send=got.append) is None  # sábado

    # comandos del bot
    import bot
    msgs = [{"update_id": 5, "message": {"chat": {"id": 42}, "text": "/lista"}},
            {"update_id": 6, "message": {"chat": {"id": 42}, "text": "/posiciones@qxbot"}},
            {"update_id": 7, "message": {"chat": {"id": 99}, "text": "/lista"}},
            {"update_id": 8, "message": {"chat": {"id": 42}, "text": "hola"}},
            {"update_id": 9, "message": {"chat": {"id": 42}, "text": "/resultados"}},
            {"update_id": 10, "message": {"chat": {"id": 42}, "text": "/noticias"}}]
    seen = []
    def get(token, offset=None):
        seen.append(offset); return [] if offset else msgs
    out = []
    assert bot.run(st, fa3, token="t", chat=42, send=out.append, get=get, today=dt.date(2026, 10, 23)) == 5
    assert seen == [None, 11], "confirma los mensajes leídos"
    assert "Lista swing · señal 2026-10-22" in out[0]
    assert "Señal 2026-10-21" in out[1] and "Señal 2026-10-22" in out[1], out[1]
    assert "Comandos de QX" in out[2] and "Swing 5 días" in out[3]
    assert "Noticias del día · 2026-10-22" in out[4] and "Temas en aumento" in out[4], out[4]


def test_earnings_parse():
    from qx import earnings as EA
    class R:
        text = "symbol,name,reportDate,fiscalDateEnding,estimate,currency,timeOfTheDay\r\nAAPL,APPLE,2026-11-02,2026-09-30,2.0,USD,post-market\r\nBRK-B,BERKSHIRE,2026-11-03,,,USD,\r\n"
        def raise_for_status(self): pass
    class Sess:
        def get(self, *a, **k): return R()
    rows = EA.fetch("k", session=Sess())
    assert rows[0] == {"symbol": "AAPL", "report_date": "2026-11-02", "time": "post-market"} and rows[1]["symbol"] == "BRK.B"
    assert EA.in_window(rows, "2026-10-30", "2026-11-02") == {"AAPL": "2026-11-02"}
    class Bad(R):
        text = '{"Information": "rate limit"}'
    class S2:
        def get(self, *a, **k): return Bad()
    try:
        EA.fetch("k", session=S2()); assert False
    except RuntimeError:
        pass


def test_trade_rules():
    # gap mayor a 1 ATR: no se compra
    assert E.trade_at(105, 113, 101, 112, 100, 10)[1] == "OK"
    assert E.trade_at(111, 113, 109, 112, 100, 10)[1] == "SKIPPED"
    # stop gana si el día toca los dos
    r, f = E.trade_at(100, 140, 80, 120, 100, 10)
    assert f == "STOP" and abs(r - (-0.15)) < 1e-9
    r, f = E.trade_at(100, 131, 90, 120, 100, 10)
    assert f == "TARGET" and abs(r - 0.30) < 1e-9


def test_session_cutoff():
    from qx.data_alpaca import last_completed_session
    cal = [{"date": "2026-10-20", "close": "16:00"}, {"date": "2026-10-21", "close": "16:00"}]
    assert last_completed_session(cal, dt.datetime(2026, 10, 21, 16, 10, tzinfo=NY)) == "2026-10-20"
    assert last_completed_session(cal, dt.datetime(2026, 10, 21, 16, 25, tzinfo=NY)) == "2026-10-21"


def test_swing_score_skips_gap():
    from qx import swing as SW
    dates = ["2026-10-20", "2026-10-21", "2026-10-22"]
    o = np.array([[100, 100, 110.0], [50, 50, 50], [400, 400, 400]])      # AAA abre en 110 el día de compra
    c = np.array([[100, 100, 121.0], [50, 50, 55], [400, 400, 404]])
    p = E.Panel(dates, ["AAA", "BBB", "SPY"], o, c, c, c, np.ones_like(c))
    coh = {"2026-10-21": ["AAA", "BBB"]}
    full = SW.score_session(p, "2026-10-22", coh, dates)
    assert abs(full["ret"] - ((0.10 - SW.COST) + (0.10 - SW.COST)) / 2 / SW.HOLD) < 1e-9
    lim = {"2026-10-21": {"AAA": 105.0, "BBB": 60.0}}                      # AAA abrió arriba de su límite
    got = SW.score_session(p, "2026-10-22", coh, dates, lim)
    assert abs(got["ret"] - (0.0 + (0.10 - SW.COST)) / 2 / SW.HOLD) < 1e-9, got


def test_news_spanish():
    from qx import translate as T
    fake = lambda xs: ["ES:" + x for x in xs]
    mk = {"d": "2026-10-21", "headlines": {"movers": [{"s": "AAA", "h": "Beats estimates"}], "macro": ["Fed holds rates"]}}
    T.news_day_es(mk, fake)
    hd = mk["headlines"]
    assert hd["movers"][0] == {"s": "AAA", "h": "ES:Beats estimates", "h_en": "Beats estimates"}
    assert hd["macro"] == ["ES:Fed holds rates"] and hd["macro_en"] == ["Fed holds rates"] and hd["lang"] == "es"
    T.news_day_es(mk, fake)                                  # ya traducido: no traduce dos veces
    assert hd["movers"][0]["h"] == "ES:Beats estimates"

    class S:                                                  # la función de Supabase contesta o falla
        def __init__(self, ok): self.ok, self.calls = ok, []
        def post(self, url, json, headers, timeout):
            self.calls.append(json)
            if not self.ok:
                raise RuntimeError("caída")
            r = type("R", (), {})()
            r.raise_for_status = lambda: None
            r.json = lambda: {"es": ["es " + t for t in json["texts"]]}
            return r
    s = S(True)
    assert T.to_es(["a", "b", "a", ""], url="u", key="k", session=s) == ["es a", "es b", "es a", ""]
    assert s.calls == [{"action": "translate", "texts": ["a", "b"]}], "sin repetidos ni vacíos"
    assert T.to_es(["a"], url="u", key="k", session=S(False), log=lambda m: None) == ["a"], "si falla, queda en inglés"
    assert T.to_es(["a"], url="", key="") == ["a"], "sin Supabase (pruebas locales) no traduce"


def test_clean_rows():
    from qx.store import clean_rows
    rows = [{"symbol": "PEPG", "flag": "NODATA"}, {"symbol": "AMD", "flag": "OK", "ret": float("nan"), "cc": 0.01}]
    got = clean_rows(rows)
    assert got[0] == {"symbol": "PEPG", "flag": "NODATA", "ret": None, "cc": None}, "mismas columnas en todo el lote"
    assert got[1]["ret"] is None and got[1]["cc"] == 0.01, "NaN se manda como null"


if __name__ == "__main__":
    test_trade_rules(); test_earnings_parse(); test_session_cutoff(); test_swing_score_skips_gap(); test_news_spanish(); test_clean_rows(); test_end_to_end(); print("ok")
