#!/usr/bin/env python3
"""
Autonomous 24/7 Public ISIN NAV Collector (GitHub Actions Cloud Worker).
Fetches official daily EUR Net Asset Values (Valor Liquidativo) for the tracked ISINs
in `public-funds.json` using verified live endpoints (Yahoo Finance v8 Chart + Meta,
QueFondos 6-decimal EUR ficha, Finect JSON-LD, and Financial Times Tearsheet)
and updates `nav-feed.json` (contains ONLY public market quotes, zero personal data).
"""

import datetime
import html
import json
import os
import re
import urllib.parse
import urllib.request

ROOT_DIR = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
PUBLIC_FUNDS_PATH = os.path.join(ROOT_DIR, "public-funds.json")
NAV_FEED_PATH = os.path.join(ROOT_DIR, "nav-feed.json")

# Live-verified exact EUR Accumulation share-class symbols on Yahoo Finance (.F)
KNOWN_MORNINGSTAR_IDS = {
    "IE00BYX5NX33": "0P0001CLDK",
    "IE0007987708": "0P00000RN9",
    "IE000QAZP7L2": "0P0001XF3Z",
}

USER_AGENT = (
    "Mozilla/5.0 (Windows NT 10.0; Win64; x64) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)


def http_get(url, timeout=15, accept="application/json,text/html,*/*"):
    req = urllib.request.Request(
        url,
        headers={
            "User-Agent": USER_AGENT,
            "Accept": accept,
            "Accept-Language": "es-ES,es;q=0.9,en;q=0.8",
        },
    )
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        raw = resp.read()
        charset = resp.headers.get_content_charset() or "utf-8"
        return raw.decode(charset, errors="replace")


def decimal_places(num):
    s = f"{num:.4f}".rstrip("0").rstrip(".")
    return len(s.split(".")[1]) if "." in s else 0


def fetch_yahoo_series(isin, hint_id=None):
    symbols = []
    m_id = KNOWN_MORNINGSTAR_IDS.get(isin) or hint_id
    if m_id:
        symbols.append(f"{m_id}.F" if not m_id.endswith(".F") else m_id)
    try:
        s_url = (
            f"https://query2.finance.yahoo.com/v1/finance/search"
            f"?q={urllib.parse.quote(isin)}&quotesCount=5&newsCount=0"
        )
        s_obj = json.loads(http_get(s_url))
        for q in s_obj.get("quotes") or []:
            sym = q.get("symbol")
            # Prefer Morningstar .F mutual fund NAV feeds over exchange secondary listings (.SG)
            if sym and sym.startswith("0P") and sym not in symbols:
                symbols.append(sym)
    except Exception:
        pass

    for sym in symbols:
        try:
            c_url = (
                f"https://query1.finance.yahoo.com/v8/finance/chart/"
                f"{urllib.parse.quote(sym)}?range=3mo&interval=1d"
            )
            c_obj = json.loads(http_get(c_url))
            res = (c_obj.get("chart") or {}).get("result") or []
            if not res:
                continue
            r0 = res[0]
            meta = r0.get("meta") or {}
            currency = str(meta.get("currency") or "").upper()
            if currency and currency != "EUR":
                continue

            pts = {}
            timestamps = r0.get("timestamp") or []
            closes = (((r0.get("indicators") or {}).get("quote") or [{}])[0]).get("close") or []
            for ts, cl in zip(timestamps, closes):
                if ts and cl is not None and float(cl) > 0:
                    iso = datetime.datetime.fromtimestamp(ts, tz=datetime.timezone.utc).strftime("%Y-%m-%d")
                    pts[iso] = round(float(cl), 4)

            # Include latest regularMarketPrice + regularMarketTime (often 1 trading day ahead of close array!)
            reg_price = meta.get("regularMarketPrice")
            reg_time = meta.get("regularMarketTime")
            if reg_price and reg_time and float(reg_price) > 0:
                reg_iso = datetime.datetime.fromtimestamp(
                    float(reg_time), tz=datetime.timezone.utc
                ).strftime("%Y-%m-%d")
                pts[reg_iso] = round(float(reg_price), 4)

            if pts:
                return pts
        except Exception:
            continue
    return {}


def fetch_quefondos_latest(isin):
    try:
        url = f"https://www.quefondos.com/es/fondos/ficha/index.html?isin={urllib.parse.quote(isin)}"
        raw_html = http_get(url)
        clean = re.sub(r"<[^>]+>", " ", html.unescape(raw_html))
        clean = re.sub(r"\s+", " ", clean)
        m_val = re.search(r"Valor liquidativo\s*:?\s*([0-9]{1,4},[0-9]{2,6})\s*EUR", clean, re.IGNORECASE)
        m_dt = re.search(r"Fecha\s*:?\s*([0-3][0-9])/([0-1][0-9])/(20[2-9][0-9])", clean, re.IGNORECASE)
        if m_val and m_dt:
            val_str = m_val.group(1).replace(".", "").replace(",", ".")
            price = round(float(val_str), 4)
            dd, mm, yyyy = m_dt.group(1), m_dt.group(2), m_dt.group(3)
            iso = f"{yyyy}-{mm}-{dd}"
            if price > 0:
                return {iso: price}
    except Exception:
        pass
    return {}


def fetch_finect_latest(isin):
    try:
        url = f"https://www.finect.com/fondos-inversion/{urllib.parse.quote(isin)}"
        raw_html = http_get(url)
        m_price = re.search(
            r'"price"\s*:\s*"([0-9]+(?:\.[0-9]+)?)"\s*,\s*"priceCurrency"\s*:\s*"EUR"',
            raw_html,
        )
        if not m_price:
            return {}
        price = round(float(m_price.group(1)), 4)
        # Look for date near NAV or default to latest business date if accompanied by date string
        m_dt = re.search(r"Valor liquidativo[^0-9]{0,40}([0-3][0-9])/([0-1][0-9])/(20[2-9][0-9])", raw_html)
        if m_dt:
            iso = f"{m_dt.group(3)}-{m_dt.group(2)}-{m_dt.group(1)}"
            return {iso: price}
    except Exception:
        pass
    return {}


def fetch_ft_latest(isin):
    months = {
        "jan": "01", "feb": "02", "mar": "03", "apr": "04",
        "may": "05", "jun": "06", "jul": "07", "aug": "08",
        "sep": "09", "oct": "10", "nov": "11", "dec": "12",
    }
    try:
        url = f"https://markets.ft.com/data/funds/tearsheet/summary?s={urllib.parse.quote(isin)}:EUR"
        raw_html = http_get(url)
        if "Price (EUR)" not in raw_html and "(EUR)" not in raw_html:
            return {}
        m_price = re.search(
            r'Price\s*\(EUR\)</span>\s*<span[^>]*class="mod-ui-data-list__value"[^>]*>\s*([0-9.,]+)',
            raw_html,
            re.IGNORECASE,
        )
        m_date = re.search(
            r"as of\s+([A-Za-z]{3})\s+([0-3]?[0-9])\s+(20[2-9][0-9])",
            raw_html,
            re.IGNORECASE,
        )
        if m_price and m_date:
            price = round(float(m_price.group(1).replace(",", "")), 4)
            mon = months.get(m_date.group(1).lower())
            day = m_date.group(2).zfill(2)
            yr = m_date.group(3)
            if mon and price > 0:
                return {f"{yr}-{mon}-{day}": price}
    except Exception:
        pass
    return {}


def merge_fund_points(existing_map, new_points):
    merged = dict(existing_map or {})
    sorted_dates = sorted(merged.keys())
    ref_price = merged[sorted_dates[-1]] if sorted_dates else None

    for iso, price in sorted(new_points.items()):
        if not re.match(r"^\d{4}-\d{2}-\d{2}$", iso) or price <= 0.05:
            continue
        if ref_price and ref_price > 0:
            ratio = price / ref_price
            if ratio > 1.55 or ratio < 0.45:
                continue
        prev_for_day = merged.get(iso)
        same_rounded_quote = (
            prev_for_day is not None and abs(round(float(price), 2) - round(float(prev_for_day), 2)) < 0.001
        )
        if (
            prev_for_day is None
            or not same_rounded_quote
            or decimal_places(price) >= decimal_places(prev_for_day)
        ):
            merged[iso] = round(float(price), 4)
            ref_price = merged[iso]

    trimmed_keys = sorted(merged.keys())[-400:]
    return {k: merged[k] for k in trimmed_keys}


def main():
    if os.path.exists(PUBLIC_FUNDS_PATH):
        with open(PUBLIC_FUNDS_PATH, "r", encoding="utf-8") as f:
            cfg = json.load(f)
        funds_list = cfg.get("funds") or []
    else:
        funds_list = [
            {"isin": k, "morningstarId": v} for k, v in KNOWN_MORNINGSTAR_IDS.items()
        ]

    if os.path.exists(NAV_FEED_PATH):
        try:
            with open(NAV_FEED_PATH, "r", encoding="utf-8") as f:
                feed = json.load(f)
        except Exception:
            feed = {}
    else:
        feed = {}

    by_isin = feed.get("byIsin") if isinstance(feed.get("byIsin"), dict) else {}
    sources_used = {}

    for entry in funds_list:
        isin = str(entry.get("isin") or "").strip().upper()
        if not isin:
            continue
        hint_id = KNOWN_MORNINGSTAR_IDS.get(isin) or entry.get("morningstarId")
        collected = {}
        used = []

        # 1. Yahoo Finance v8 Chart + regularMarketPrice (3-month daily 4-decimal series)
        yh_pts = fetch_yahoo_series(isin, hint_id=hint_id)
        if yh_pts:
            collected.update(yh_pts)
            used.append(f"yahoo({len(yh_pts)})")

        # 2. QueFondos Spanish Ficha (6-decimal exact EUR NAV)
        qf_pts = fetch_quefondos_latest(isin)
        if qf_pts:
            for dt_k, p_v in qf_pts.items():
                if dt_k not in collected or decimal_places(p_v) >= decimal_places(collected[dt_k]):
                    collected[dt_k] = p_v
            used.append("quefondos")

        # 3. Finect JSON-LD
        fn_pts = fetch_finect_latest(isin)
        if fn_pts:
            for dt_k, p_v in fn_pts.items():
                if dt_k not in collected or decimal_places(p_v) >= decimal_places(collected[dt_k]):
                    collected[dt_k] = p_v
            used.append("finect")

        # 4. Financial Times fallback
        if not collected:
            ft_pts = fetch_ft_latest(isin)
            if ft_pts:
                collected.update(ft_pts)
                used.append("ft")

        by_isin[isin] = merge_fund_points(by_isin.get(isin, {}), collected)
        sources_used[isin] = used
        latest_dt = sorted(by_isin[isin].keys())[-1] if by_isin[isin] else "none"
        latest_val = by_isin[isin].get(latest_dt) if by_isin[isin] else None
        print(f"[{isin}] latest={latest_dt} nav={latest_val} sources={','.join(used) or 'cached'}")

    output = {
        "schemaVersion": 1,
        "updatedAt": datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ"),
        "sources": sources_used,
        "byIsin": by_isin,
    }

    with open(NAV_FEED_PATH, "w", encoding="utf-8") as f:
        json.dump(output, f, indent=2, ensure_ascii=False)
        f.write("\n")


if __name__ == "__main__":
    main()
