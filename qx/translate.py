"""Traducción de titulares al español. La hace la función fundamentals de Supabase (Claude Haiku), que guarda
cada traducción en su caché; así la llave de Anthropic vive sólo en los secretos de Supabase.
Si algo falla se queda el texto original en inglés: una noticia en inglés es mejor que ninguna."""
from __future__ import annotations

import requests

from . import config as C


def to_es(texts, url=None, key=None, session=requests, log=print):
    """Lista de textos en inglés -> misma lista en español (o el original si no se pudo)."""
    texts = [t or "" for t in texts]
    url, key = (url or C.SUPABASE_URL), (key or C.SUPABASE_KEY)
    todo = [t for t in dict.fromkeys(texts) if t.strip()]
    if not todo or not url or not key:
        return texts
    out = {}
    for i in range(0, len(todo), 40):
        part = todo[i:i + 40]
        try:
            r = session.post(f"{url}/functions/v1/fundamentals", json={"action": "translate", "texts": part},
                             headers={"Authorization": f"Bearer {key}", "apikey": key}, timeout=90)
            r.raise_for_status()
            es = r.json().get("es") or []
            if len(es) == len(part):
                out.update({a: b for a, b in zip(part, es) if isinstance(b, str) and b.strip()})
        except Exception as e:          # noqa: BLE001 - la traducción nunca debe tumbar la rutina
            log(f"[traducción] no se pudo traducir ({str(e)[:120]}); se quedan en inglés")
    return [out.get(t, t) for t in texts]


def news_day_es(mk: dict, tr=to_es) -> dict:
    """Traduce los titulares guardados de un día (news_market.headlines). Guarda el original en h_en / macro_en."""
    hd = mk.get("headlines") or {}
    movers, macro = hd.get("movers") or [], hd.get("macro") or []
    if hd.get("lang") == "es" or not (movers or macro):
        return mk
    en = [m.get("h_en") or m.get("h", "") for m in movers] + list(hd.get("macro_en") or macro)
    es = tr(en)
    for m, a, b in zip(movers, en, es):
        m["h_en"], m["h"] = a, b
    hd["macro_en"] = en[len(movers):]
    hd["macro"] = es[len(movers):]
    hd["lang"] = "es" if es != en else "en"
    mk["headlines"] = hd
    return mk
