#!/usr/bin/env python3
"""YUEL proxy pipeline.

Fetches public proxy feeds, validates and deduplicates entries, tags
countries where available, samples TCP connect latency, and publishes
JSON + TXT outputs into /data. Python 3 standard library only.
"""
import concurrent.futures as cf
import json
import os
import random
import re
import socket
import statistics
import time
from collections import defaultdict
from datetime import datetime, timezone
from urllib.request import Request, urlopen

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DATA = os.path.join(ROOT, "data")

PROTOCOLS = ("http", "https", "socks4", "socks5")

# Primary feed: proxifly JSON (protocol + ip + port + geolocation.country)
GEO_JSON_SOURCES = [
    "https://raw.githubusercontent.com/proxifly/free-proxy-list/main/proxies/all/data.json",
]

# Secondary feeds: plain per-protocol TXT lists (geo merged from proxifly map)
TXT_SOURCES = {
    "http": [
        "https://raw.githubusercontent.com/monosans/proxy-list/main/proxies/http.txt",
    ],
    "socks4": [
        "https://raw.githubusercontent.com/monosans/proxy-list/main/proxies/socks4.txt",
    ],
    "socks5": [
        "https://raw.githubusercontent.com/monosans/proxy-list/main/proxies/socks5.txt",
    ],
}

LINE_RE = re.compile(r"^(?:[a-z0-9]+://)?(\d{1,3}(?:\.\d{1,3}){3}):(\d{2,5})$", re.IGNORECASE)
LATENCY_SAMPLE = 400
LATENCY_WORKERS = 64
LATENCY_TIMEOUT = 2.0
MIN_COUNTRY_COUNT = 5
HTTP_TIMEOUT = 25


def http_get(url, timeout=HTTP_TIMEOUT):
    req = Request(url, headers={"User-Agent": "YUEL-pipeline/1.0 (+https://github.com/EPODONIOSz/YUEL)"})
    with urlopen(req, timeout=timeout) as resp:
        return resp.read().decode("utf-8", "replace")


def parse_line(line):
    m = LINE_RE.match(line.strip())
    if not m:
        return None
    ip, port = m.group(1), int(m.group(2))
    if not (1 <= port <= 65535):
        return None
    octets = ip.split(".")
    if any(int(o) > 255 for o in octets):
        return None
    return ip, port


def fetch_geo_map():
    """ip -> country code, from proxifly JSON feed."""
    geo = {}
    for url in GEO_JSON_SOURCES:
        try:
            raw = json.loads(http_get(url))
            if not isinstance(raw, list):
                continue
            for item in raw:
                try:
                    ip = str(item.get("ip", "")).strip()
                    port = int(item.get("port", 0))
                    proto = str(item.get("protocol", "")).strip().lower()
                    if proto not in PROTOCOLS or not ip or not (1 <= port <= 65535):
                        continue
                    country = item.get("geolocation") or {}
                    if isinstance(country, dict):
                        cc = (country.get("country") or "").strip().upper()
                    else:
                        cc = str(country).strip().upper()
                    if cc and len(cc) == 2:
                        geo[(proto, ip, port)] = cc
                        geo.setdefault(ip, cc)
                except (TypeError, ValueError):
                    continue
            print(f"[geo] {url.rsplit('/', 1)[-1]}: {len(raw)} entries")
            break
        except Exception as exc:
            print(f"[geo] failed {url}: {exc}")
    return geo


def collect():
    """Return {(type, ip, port): country_code_or_empty}, plus source stats."""
    pool = {}
    geo = fetch_geo_map()
    sources_ok, sources_total = 0, 0

    # proxifly JSON also contributes entries directly
    for url in GEO_JSON_SOURCES:
        sources_total += 1
        try:
            raw = json.loads(http_get(url))
            for item in raw:
                try:
                    ip = str(item.get("ip", "")).strip()
                    port = int(item.get("port", 0))
                    proto = str(item.get("protocol", "")).strip().lower()
                    if proto not in PROTOCOLS or not ip or not (1 <= port <= 65535):
                        continue
                    country = item.get("geolocation") or {}
                    if isinstance(country, dict):
                        cc = (country.get("country") or "").strip().upper()
                    else:
                        cc = str(country).strip().upper()
                    if not (cc and len(cc) == 2):
                        cc = geo.get(ip, "")
                    pool[(proto, ip, port)] = cc
                except (TypeError, ValueError):
                    continue
            sources_ok += 1
            print(f"[src] proxifly data.json ok, running total {len(pool)}")
        except Exception as exc:
            print(f"[src] failed {url}: {exc}")

    for proto, urls in TXT_SOURCES.items():
        for url in urls:
            sources_total += 1
            try:
                text = http_get(url)
                added = 0
                for line in text.splitlines():
                    parsed = parse_line(line)
                    if not parsed:
                        continue
                    ip, port = parsed
                    key = (proto, ip, port)
                    if key not in pool:
                        pool[key] = geo.get(ip, "")
                        added += 1
                sources_ok += 1
                print(f"[src] {proto} {url.rsplit('/', 2)[-2]}: +{added}, total {len(pool)}")
            except Exception as exc:
                print(f"[src] failed {url}: {exc}")

    return pool, sources_ok, sources_total


def tcp_latency(ip, port, timeout=LATENCY_TIMEOUT):
    s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    s.settimeout(timeout)
    t0 = time.perf_counter()
    try:
        s.connect((ip, int(port)))
        return int((time.perf_counter() - t0) * 1000)
    except Exception:
        return None
    finally:
        try:
            s.close()
        except Exception:
            pass


def sample_latency(pool):
    """Proportional sample per protocol, measured with a thread pool."""
    by_type = defaultdict(list)
    for (proto, ip, port) in pool:
        by_type[proto].append((ip, port))
    sample = []
    for proto in PROTOCOLS:
        items = by_type.get(proto, [])
        k = min(len(items), max(1, round(LATENCY_SAMPLE * len(items) / max(1, len(pool)))))
        sample.extend((proto, ip, port) for ip, port in random.sample(items, k))
    results = {}
    with cf.ThreadPoolExecutor(max_workers=LATENCY_WORKERS) as ex:
        futs = {ex.submit(tcp_latency, ip, port): (proto, ip, port) for proto, ip, port in sample}
        for fut in cf.as_completed(futs):
            results[futs[fut]] = fut.result()
    return results


def write_txt(path, proto, entries, updated):
    lines = [
        f"# YUEL | type: {proto} | updated: {updated} | count: {len(entries)}",
        f"# format: {proto}://ip:port | source: github.com/EPODONIOSz/YUEL",
    ]
    lines.extend(entries)
    with open(path, "w", encoding="utf-8") as fh:
        fh.write("\n".join(lines) + "\n")


def main():
    os.makedirs(DATA, exist_ok=True)
    updated = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")

    pool, sources_ok, sources_total = collect()
    if not pool:
        raise SystemExit("no proxies collected; aborting without publishing")

    print(f"[lat] sampling up to {LATENCY_SAMPLE} proxies...")
    latency = sample_latency(pool)
    checked = {k: v for k, v in latency.items() if v is not None}
    median_ms = int(statistics.median(checked.values())) if checked else None
    print(f"[lat] reachable {len(checked)}/{len(latency)}, median {median_ms} ms")

    proxies = []
    for (proto, ip, port), cc in sorted(pool.items(), key=lambda kv: (kv[0][0], kv[0][1], kv[0][2])):
        proxies.append({
            "type": proto,
            "ip": ip,
            "port": port,
            "country": cc or None,
            "latency_ms": latency.get((proto, ip, port)),
        })

    counts = {p: sum(1 for x in proxies if x["type"] == p) for p in PROTOCOLS}
    by_country = defaultdict(int)
    country_detail = defaultdict(lambda: defaultdict(int))
    for x in proxies:
        cc = x["country"]
        if cc:
            by_country[cc] += 1
            country_detail[cc][x["type"]] += 1

    # per-country index (consumed by proxies.json payload and split files)
    index = {}
    for cc, total in sorted(by_country.items(), key=lambda kv: -kv[1]):
        if total < MIN_COUNTRY_COUNT:
            continue
        index[cc] = {
            "total": total,
            "types": {p: country_detail[cc][p] for p in PROTOCOLS if country_detail[cc][p]},
        }

    # proxies.json (full dataset)
    payload = {
        "updated_at": updated,
        "generated_by": "YUEL pipeline (scripts/collect.py)",
        "total": len(proxies),
        "counts": counts,
        "countries_count": len(by_country),
        "countries_index": index,
        "latency_checked": len(checked),
        "latency_sampled": len(latency),
        "latency_median_ms": median_ms,
        "sources_ok": sources_ok,
        "sources_total": sources_total,
        "proxies": proxies,
    }
    with open(os.path.join(DATA, "proxies.json"), "w", encoding="utf-8") as fh:
        json.dump(payload, fh, separators=(",", ":"))

    # per-type TXT + all.txt
    type_lines = {}
    for proto in PROTOCOLS:
        entries = [f"{proto}://{x['ip']}:{x['port']}" for x in proxies if x["type"] == proto]
        type_lines[proto] = entries
        write_txt(os.path.join(DATA, f"{proto}.txt"), proto, entries, updated)
    all_entries = [e for proto in PROTOCOLS for e in type_lines[proto]]
    with open(os.path.join(DATA, "all.txt"), "w", encoding="utf-8") as fh:
        fh.write(f"# YUEL | all types | updated: {updated} | count: {len(all_entries)}\n")
        fh.write("\n".join(all_entries) + "\n")

    # per-country-per-type splits (above threshold)
    cc_dir = os.path.join(DATA, "countries")
    os.makedirs(cc_dir, exist_ok=True)
    for cc, info in index.items():
        cc_path = os.path.join(cc_dir, cc)
        os.makedirs(cc_path, exist_ok=True)
        for proto in info["types"]:
            entries = [
                f"{proto}://{x['ip']}:{x['port']}"
                for x in proxies if x["type"] == proto and x["country"] == cc
            ]
            write_txt(os.path.join(cc_path, f"{proto}.txt"), proto, entries, updated)
    with open(os.path.join(cc_dir, "index.json"), "w", encoding="utf-8") as fh:
        json.dump({"updated_at": updated, "min_count": MIN_COUNTRY_COUNT, "countries": index}, fh)

    # stats.json (compact)
    with open(os.path.join(DATA, "stats.json"), "w", encoding="utf-8") as fh:
        json.dump({
            "updated_at": updated,
            "total": len(proxies),
            "counts": counts,
            "countries_count": len(by_country),
            "latency_checked": len(checked),
            "latency_median_ms": median_ms,
            "sources_ok": sources_ok,
            "sources_total": sources_total,
        }, fh, indent=1)

    # shields.io endpoint badge
    with open(os.path.join(DATA, "badge.json"), "w", encoding="utf-8") as fh:
        json.dump({
            "schemaVersion": 1,
            "label": "proxies",
            "message": str(len(proxies)),
            "color": "38bdf8",
        }, fh)

    print(f"[done] total={len(proxies)} counts={counts} countries={len(by_country)} "
          f"country_files={sum(len(v['types']) for v in index.values())}")


if __name__ == "__main__":
    main()
