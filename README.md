<div align="center">

<img src="assets/svg/banner.svg" alt="YUEL — free proxy collector and publisher" width="100%">

# YUEL

**Fresh free proxy lists — HTTP · HTTPS · SOCKS4 · SOCKS5 — collected, validated, deduplicated, geo-tagged and published automatically every 6 hours by GitHub Actions.**

No infrastructure. No backend. No API keys. Just a pipeline, plain-text lists, and a live dashboard.

[![Live website](https://img.shields.io/badge/website-epodoniosz.github.io%2FYUEL-38bdf8?style=for-the-badge&logo=github)](https://epodoniosz.github.io/YUEL/)
[![Proxy count](https://img.shields.io/endpoint?url=https%3A%2F%2Fraw.githubusercontent.com%2FEPODONIOSz%2FYUEL%2Fmain%2Fdata%2Fbadge.json&style=for-the-badge)](data/proxies.json)
[![Pipeline](https://img.shields.io/badge/pipeline-github_actions-a78bfa?style=for-the-badge&logo=githubactions)](https://github.com/EPODONIOSz/YUEL/actions/workflows/pipeline.yml)
[![License](https://img.shields.io/badge/license-MIT-f472b6?style=for-the-badge)](LICENSE)

[Website](https://epodoniosz.github.io/YUEL/) · [Browse data](#data-layout) · [Quick start](#quick-start) · [How it works](#how-it-works) · [Pipeline runs](https://github.com/EPODONIOSz/YUEL/actions/workflows/pipeline.yml)

</div>

---

## How it works

<img src="assets/svg/pipeline.svg" alt="YUEL pipeline: sources, fetch, validate, dedup, geo, publish" width="100%">

Every 6 hours a scheduled GitHub Actions workflow runs the whole pipeline:

1. **Sources** — pulls raw lists from public proxy feeds (proxifly with country metadata, monosans per-protocol lists)
2. **Fetch** — downloads every feed with polite timeouts and retries
3. **Validate** — strict `ip:port` parsing, port range and octet checks, protocol normalization
4. **Dedup** — collapses everything into one unique set per protocol
5. **Geo** — tags each proxy with a country code where a feed provides one
6. **Publish** — writes JSON + TXT outputs, commits them to `/data`, and GitHub Pages redeploys the site automatically

## Proxy types

<img src="assets/svg/types.svg" alt="HTTP, HTTPS, SOCKS4 and SOCKS5 protocol cards" width="100%">

| Protocol | List file | Line format |
| --- | --- | --- |
| HTTP | [`data/http.txt`](https://raw.githubusercontent.com/EPODONIOSz/YUEL/main/data/http.txt) | `http://ip:port` |
| HTTPS | [`data/https.txt`](https://raw.githubusercontent.com/EPODONIOSz/YUEL/main/data/https.txt) | `https://ip:port` |
| SOCKS4 | [`data/socks4.txt`](https://raw.githubusercontent.com/EPODONIOSz/YUEL/main/data/socks4.txt) | `socks4://ip:port` |
| SOCKS5 | [`data/socks5.txt`](https://raw.githubusercontent.com/EPODONIOSz/YUEL/main/data/socks5.txt) | `socks5://ip:port` |

## Dashboard

<img src="assets/svg/stats.svg" alt="YUEL animated dashboard preview" width="100%">

The numbers behind this preview live on the **[website dashboard](https://epodoniosz.github.io/YUEL/)** — total proxy count, per-protocol breakdown, per-country counts, last-refresh time and a searchable, filterable table.

## Data layout

```text
data/
├── proxies.json          # full dataset: type, ip, port, country, latency sample
├── stats.json            # compact summary for quick checks
├── badge.json            # shields.io endpoint badge (live proxy count)
├── http.txt              # http://ip:port
├── https.txt             # https://ip:port
├── socks4.txt            # socks4://ip:port
├── socks5.txt            # socks5://ip:port
├── all.txt               # every proxy, one type://ip:port per line
└── countries/
    ├── index.json        # country -> per-type counts
    └── <CC>/
        ├── http.txt      # per-country-per-type split
        ├── https.txt
        ├── socks4.txt
        └── socks5.txt
```

Every `.txt` file starts with header comments (`# YUEL | type | updated | count`) so consumers can detect stale files at a glance.

## Quick start

Grab a list with `curl`:

```bash
curl -O https://raw.githubusercontent.com/EPODONIOSz/YUEL/main/data/socks5.txt
```

Or load the JSON in Python:

```python
import requests

data = requests.get(
    "https://raw.githubusercontent.com/EPODONIOSz/YUEL/main/data/proxies.json",
    timeout=30,
).json()

print("total:", data["total"], "updated:", data["updated_at"])
for p in data["proxies"][:10]:
    print(p["type"] + "://" + p["ip"] + ":" + str(p["port"]), p.get("country") or "--")
```

Filter by country straight from the split files:

```bash
curl -O https://raw.githubusercontent.com/EPODONIOSz/YUEL/main/data/countries/US/socks5.txt
```

## Website

The GitHub Pages site is a zero-framework single page (HTML + CSS + vanilla JS) wired directly to `data/proxies.json`:

- live count-up stats and last-refresh time
- filter by protocol, country and text search
- copy any proxy as `type://ip:port` in one click
- per-country download cards
- latency shown as plain text, no graphs pretending to be precise

All colors on the site are driven by [`assets/tokens.json`](assets/tokens.json) — the same palette used in the artwork on this page.

## Automation

| | |
| --- | --- |
| Schedule | `cron 0 */6 * * *` (every 6 hours) + manual `workflow_dispatch` |
| Runner | `ubuntu-latest`, Python 3.12 standard library only |
| Output | commit to `data/` on `main`, badge.json for the live count badge |
| Site | GitHub Pages redeploys from `main` after every pipeline commit |

Want the lists more or less fresh? Change the cron line in [`.github/workflows/pipeline.yml`](.github/workflows/pipeline.yml).

## Disclaimer

This project aggregates publicly available free proxy lists for research and educational use. Free proxies are operated by third parties and can be unstable, slow or malicious — never send credentials or sensitive traffic through them, and use everything here responsibly and in line with the law and the [MIT license](LICENSE).
