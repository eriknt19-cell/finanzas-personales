#!/usr/bin/env python3
"""
Autonomous 24/7 Public ISIN NAV Collector (GitHub Actions Cloud Worker).
Fetches official daily EUR Net Asset Values (Valor Liquidativo) for the tracked ISINs
in `public-funds.json` and updates `nav-feed.json` (contains ONLY public market quotes,
zero personal financial data).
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

KNOWN_MORNINGSTAR_IDS = {
    "IE00BYX5NX33": "0P0001CLDK",
    "IE0007987708": "0P00000RQ8",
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


def parse_morningstar_payload(text):
    out = {}
    data = json.loads(text)
    if isinstance(data, list):
        for row in data:
            if isinstance(row, list) and len(row) >= 2:
                ms, val = row[0], row[1]
                dt = datetime.datetime.fromtimestamp(ms / 1000.0, tz=datetime.timezone.utc)
                iso = dt.strftime("%Y-%m-%d")
                price = round(float(val), 4)
                if price > 0:
                    out[iso] = price
    elif isinstance(data, dict):
        sec_list = data.get("TimeSeries", {}).get("Security", [])
        for sec in sec_list:
            for hd in sec.get("HistoryDetail", []):
                iso = str(hd.get("EndDate", ""))[:10]
                val = hd.get("Value")
                if re.match(r"^\d{4}-\d{2}-\d{2}$", iso) and val is not None:
                    price = round(float(val), 4)
                    if price > 0:
                        out[iso] = price
    return out


def discover_morningstar_secid(isin):
    for host, univ in [
        ("tools.morningstar.es", "FOESP$$ALL|FOGBR$$ALL"),
        ("tools.morningstar.co.uk", "FOGBR$$ALL|FOESP$$ALL"),
    ]:
        try:
            q_univ = urllib.parse.quote(univ, safe="")
            url = (
                f"https://{host}/api/rest.svc/klr5zyak8x/security/screener"
                f"?page=1&pageSize=5&outputType=json&languageId=es-ES&currencyId=EUR"
                f"&universeIds={q_univ}&securityDataPoints=SecId|TenforeId|ClosePrice|PriceCurrency"
                f"&term={urllib.parse.quote(isin)}"
            )
            txt = http_get(url)
            obj = json.loads(txt)
            rows = obj.get("rows") or []
            for r in rows:
                sec_id = r.get("SecId")
                if sec_id:
                    return sec_id
        except Exception:
            continue
    return KNOWN_MORNINGSTAR_IDS.get(isin)


def fetch_morningstar_series(isin, hint_id=None, days_back=95):
    start_date = (datetime.date.today() - datetime.timedelta(days=days_back)).strftime("%Y-%m-%d")
    candidates = [
        ("tools.morningstar.es", "isin", f"{isin}]2]0]FOESP$$ALL"),
        ("tools.morningstar.co.uk", "isin", f"{isin}]2]0]FOGBR$$ALL"),
    ]
    m_id = hint_id or KNOWN_MORNINGSTAR_IDS.get(isin) or discover_morningstar_secid(isin)
    if m_id:
        candidates.extend(
            [
                ("tools.morningstar.es", "Morningstar", f"{m_id}]2]0]FOESP$$ALL"),
                ("tools.morningstar.co.uk", "Morningstar", f"{m_id}]2]0]FOGBR$$ALL"),
                ("tools.morningstar.es", "Morningstar", f"{m_id}]2]0]FOGBR$$ALL"),
            ]
        )

    merged = {}
    for host, idtype, id_param in candidates:
        for out_type in ("COMPACTJSON", "JSON"):
            try:
                q_id = urllib.parse.quote(id_param, safe="")
                url = (
                    f"https://{host}/api/rest.svc/timeseries_price/t92wz0sj7c"
                    f"?currencyId=EUR&idtype={idtype}&frequency=daily"
                    f"&outputType={out_type}&startDate={start_date}&id={q_id}"
                )
                txt = http_get(url)
                pts = parse_morningstar_payload(txt)
                if pts:
                    merged.update(pts)
                    return merged
            except Exception:
                continue
    return merged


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


def fetch_yahoo_series(isin, hint_id=None):
    symbols = []
    m_id = hint_id or KNOWN_MORNINGSTAR_IDS.get(isin)
    if m_id:
        symbols.append(f"{m_id}.F")
    try:
        s_url = f"https://query2.finance.yahoo.com/v1/finance/search?q={urllib.parse.quote(isin)}&quotesCount=5&newsCount=0"
        s_obj = json.loads(http_get(s_url))
        for q in s_obj.get("quotes") or []:
            sym = q.get("symbol")
            if sym and sym not in symbols:
                symbols.append(sym)
    except Exception:
        pass

    for sym in symbols:
        try:
            c_url = f"https://query1.finance.yahoo.com/v8/finance/chart/{urllib.parse.quote(sym)}?range=3mo&interval=1d"
            c_obj = json.loads(http_get(c_url))
            res = (c_obj.get("chart") or {}).get("result") or []
            if not res:
                continue
            r0 = res[0]
            currency = (r0.get("meta") or {}).get("currency", "").upper()
            if currency and currency != "EUR":
                continue
            timestamps = r0.get("timestamp") or []
            closes = (((r0.get("indicators") or {}).get("quote") or [{}])[0]).get("close") or []
            pts = {}
            for ts, cl in zip(timestamps, closes):
                if ts and cl is not None and float(cl) > 0:
                    iso = datetime.datetime.fromtimestamp(ts, tz=datetime.timezone.utc).strftime("%Y-%m-%d")
                    pts[iso] = round(float(cl), 4)
            if pts:
                return pts
        except Exception:
            continue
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
        # Guardrail against corrupt upstream scrape (>55% jump vs latest known index fund NAV)
        if ref_price and ref_price > 0:
            ratio = price / ref_price
            if ratio > 1.55 or ratio < 0.45:
                continue
        prev_for_day = merged.get(iso)
        if prev_for_day is None or decimal_places(price) >= decimal_places(prev_for_day):
            merged[iso] = round(float(price), 4)
            ref_price = merged[iso]

    # Keep most recent 400 trading days per ISIN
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
        hint_id = entry.get("morningstarId") or KNOWN_MORNINGSTAR_IDS.get(isin)
        collected = {}
        used = []

        ms_pts = fetch_morningstar_series(isin, hint_id=hint_id)
        if ms_pts:
            collected.update(ms_pts)
            used.append(f"morningstar({len(ms_pts)})")

        qf_pts = fetch_quefondos_latest(isin)
        if qf_pts:
            for dt_k, p_v in qf_pts.items():
                if dt_k not in collected or decimal_places(p_v) >= decimal_places(collected[dt_k]):
                    collected[dt_k] = p_v
            used.append("quefondos")

        if not collected:
            yh_pts = fetch_yahoo_series(isin, hint_id=hint_id)
            if yh_pts:
                collected.update(yh_pts)
                used.append(f"yahoo({len(yh_pts)})")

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
