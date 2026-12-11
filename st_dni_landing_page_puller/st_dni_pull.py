#!/usr/bin/env python3
"""
ServiceTitan Marketing Pro / Ads DNI attributed-lead landing-page puller.

What it does:
1) Authenticates to ServiceTitan with OAuth client credentials.
2) Calls Marketing Ads v2 GET /attributed-leads.
3) Paginates results.
4) Finds likely landing-page / page-URL fields without assuming one exact schema.
5) Writes:
   - attributed_leads_raw.json
   - attributed_leads_flat.csv
   - dni_landing_pages.csv
   - landing_page_summary.csv
   - schema_paths.txt

This intentionally does NOT claim success if no landing-page field is present.
It prints the returned field paths so the integration can be adjusted against
what the tenant actually receives from ServiceTitan.
"""

from __future__ import annotations

import argparse
import csv
import json
import os
import sys
import time
from collections import Counter
from datetime import datetime, timedelta, timezone
from pathlib import Path
from typing import Any, Dict, Iterable, List, Optional, Tuple

import requests


PROD_AUTH = "https://auth.servicetitan.io/connect/token"
INT_AUTH = "https://auth-integration.servicetitan.io/connect/token"
PROD_API = "https://api.servicetitan.io"
INT_API = "https://api-integration.servicetitan.io"

# Ordered from most specific / likely to more generic.
LANDING_PAGE_CANDIDATES = [
    "landingpageurl",
    "landingpage",
    "landingurl",
    "entrypageurl",
    "entrypage",
    "firstpageurl",
    "firstpage",
    "conversionpageurl",
    "conversionpage",
    "pageurl",
    "sourceurl",
    "webpageurl",
    "sessionurl",
]

CALL_HINTS = {
    "call", "calls", "phone", "phonecall", "inboundcall", "leadcall", "dni"
}


def utc_iso(dt: datetime) -> str:
    return dt.astimezone(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def parse_dt(value: str) -> str:
    """Accept YYYY-MM-DD or ISO date-time and return UTC ISO-8601."""
    value = value.strip()
    if len(value) == 10:
        dt = datetime.fromisoformat(value).replace(tzinfo=timezone.utc)
        return utc_iso(dt)
    v = value.replace("Z", "+00:00")
    dt = datetime.fromisoformat(v)
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=timezone.utc)
    return utc_iso(dt)


def load_dotenv(path: Path) -> None:
    if not path.exists():
        return
    for raw in path.read_text(encoding="utf-8").splitlines():
        line = raw.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        k, v = line.split("=", 1)
        k = k.strip()
        v = v.strip().strip('"').strip("'")
        os.environ.setdefault(k, v)


def require_env(name: str, fallback: Optional[str] = None) -> str:
    v = (os.getenv(name) or (os.getenv(fallback) if fallback else "") or "").strip()
    if not v:
        names = f"{name} or {fallback}" if fallback else name
        raise SystemExit(f"Missing {names}. Put it in .env (see .env.example).")
    return v


def flatten(obj: Any, prefix: str = "") -> Dict[str, Any]:
    out: Dict[str, Any] = {}
    if isinstance(obj, dict):
        for k, v in obj.items():
            p = f"{prefix}.{k}" if prefix else str(k)
            if isinstance(v, (dict, list)):
                out.update(flatten(v, p))
            else:
                out[p] = v
    elif isinstance(obj, list):
        for i, v in enumerate(obj):
            p = f"{prefix}[{i}]"
            if isinstance(v, (dict, list)):
                out.update(flatten(v, p))
            else:
                out[p] = v
    else:
        out[prefix or "value"] = obj
    return out


def norm_key(path: str) -> str:
    leaf = path.rsplit(".", 1)[-1]
    leaf = leaf.split("[")[0]
    return "".join(ch.lower() for ch in leaf if ch.isalnum())


def looks_like_url(value: Any) -> bool:
    if not isinstance(value, str):
        return False
    s = value.strip().lower()
    return s.startswith("http://") or s.startswith("https://") or s.startswith("/")


def find_landing_page(flat: Dict[str, Any]) -> Tuple[Optional[str], Optional[str], List[Tuple[str, str]]]:
    """Return (value, field_path, all url-ish fields)."""
    urlish: List[Tuple[str, str]] = []
    for p, v in flat.items():
        if looks_like_url(v):
            urlish.append((p, str(v)))

    # Exact-ish candidate names first.
    for candidate in LANDING_PAGE_CANDIDATES:
        for p, v in flat.items():
            if norm_key(p) == candidate and looks_like_url(v):
                return str(v), p, urlish

    # Then paths containing landing/page plus a URL-looking value.
    for p, v in urlish:
        low = p.lower()
        if "landing" in low and ("page" in low or "url" in low):
            return v, p, urlish

    # Do NOT silently use arbitrary URL fields; that could be a CRM deep-link,
    # recording URL, etc. Leave unverified and expose candidates instead.
    return None, None, urlish


def first_value(flat: Dict[str, Any], names: Iterable[str]) -> Any:
    names_norm = {"".join(ch.lower() for ch in n if ch.isalnum()) for n in names}
    for p, v in flat.items():
        if norm_key(p) in names_norm and v not in (None, ""):
            return v
    return None


def is_call_record(flat: Dict[str, Any]) -> Optional[bool]:
    """True/False if detectable, None if the payload has no obvious type field."""
    type_fields = []
    for p, v in flat.items():
        nk = norm_key(p)
        if nk in {"leadtype", "type", "sourcetype", "attributiontype", "conversiontype", "channel", "medium"}:
            if isinstance(v, str):
                type_fields.append(v.lower().replace(" ", ""))
    if not type_fields:
        return None
    return any(any(h in value for h in CALL_HINTS) for value in type_fields)


class STClient:
    def __init__(self, tenant: str, client_id: str, client_secret: str, app_key: str, environment: str):
        self.tenant = tenant
        self.client_id = client_id
        self.client_secret = client_secret
        self.app_key = app_key
        self.environment = environment
        self.auth_url = PROD_AUTH if environment == "production" else INT_AUTH
        self.api_base = PROD_API if environment == "production" else INT_API
        self.session = requests.Session()
        self.token: Optional[str] = None
        self.token_expiry = 0.0

    def authenticate(self) -> None:
        r = self.session.post(
            self.auth_url,
            headers={"Content-Type": "application/x-www-form-urlencoded", "Accept": "application/json"},
            data={
                "grant_type": "client_credentials",
                "client_id": self.client_id,
                "client_secret": self.client_secret,
            },
            timeout=30,
        )
        if not r.ok:
            raise RuntimeError(f"OAuth failed ({r.status_code}): {r.text[:1000]}")
        body = r.json()
        self.token = body["access_token"]
        self.token_expiry = time.time() + int(body.get("expires_in", 900)) - 30

    def headers(self) -> Dict[str, str]:
        if not self.token or time.time() >= self.token_expiry:
            self.authenticate()
        return {
            "Authorization": f"Bearer {self.token}",
            "ST-App-Key": self.app_key,
            "Accept": "application/json",
        }

    def get(self, path: str, params: Dict[str, Any]) -> requests.Response:
        url = f"{self.api_base}{path}"
        r = self.session.get(url, headers=self.headers(), params=params, timeout=60)
        if r.status_code == 401:
            self.authenticate()
            r = self.session.get(url, headers=self.headers(), params=params, timeout=60)
        return r


def extract_records(payload: Any) -> Tuple[List[Dict[str, Any]], bool]:
    if isinstance(payload, list):
        return [x for x in payload if isinstance(x, dict)], False
    if not isinstance(payload, dict):
        return [], False
    for key in ("data", "items", "results", "leads", "attributedLeads"):
        v = payload.get(key)
        if isinstance(v, list):
            more = bool(payload.get("hasMore") or payload.get("has_more"))
            return [x for x in v if isinstance(x, dict)], more
    # A single object response is still useful for schema probing.
    return [payload], False


def fetch_attributed_leads(
    client: STClient,
    from_utc: str,
    to_utc: str,
    page_size: int,
    max_pages: int,
    extra_params: Dict[str, str],
) -> List[Dict[str, Any]]:
    path = f"/marketingads/v2/tenant/{client.tenant}/attributed-leads"
    all_rows: List[Dict[str, Any]] = []

    # The Marketing Ads Performance endpoint officially uses fromUtc/toUtc/page/pageSize;
    # Attributed Leads is in the same v2 API family. If the tenant's endpoint contract
    # differs, the API's validation response is preserved verbatim below.
    for page in range(1, max_pages + 1):
        params: Dict[str, Any] = {
            "fromUtc": from_utc,
            "toUtc": to_utc,
            "page": page,
            "pageSize": page_size,
            "includeTotal": "true",
        }
        params.update(extra_params)
        r = client.get(path, params)
        if not r.ok:
            msg = r.text[:5000]
            raise RuntimeError(
                f"Attributed Leads request failed ({r.status_code}).\n"
                f"URL: {r.url}\nResponse:\n{msg}\n\n"
                "If this is 403: enable the Marketing Ads attributed-leads read scope for the app.\n"
                "If this is 400: ServiceTitan changed/varies the query contract; the validation body above tells us the exact required parameter names."
            )
        try:
            payload = r.json()
        except Exception:
            raise RuntimeError(f"Expected JSON but got: {r.text[:2000]}")
        rows, has_more = extract_records(payload)
        all_rows.extend(rows)
        print(f"Fetched page {page}: {len(rows)} records (total {len(all_rows)})")
        if not has_more and len(rows) < page_size:
            break
        if not rows:
            break
    return all_rows


def write_csv(path: Path, rows: List[Dict[str, Any]]) -> None:
    if not rows:
        path.write_text("", encoding="utf-8")
        return
    fields: List[str] = []
    seen = set()
    for row in rows:
        for k in row.keys():
            if k not in seen:
                seen.add(k)
                fields.append(k)
    with path.open("w", newline="", encoding="utf-8-sig") as f:
        w = csv.DictWriter(f, fieldnames=fields, extrasaction="ignore")
        w.writeheader()
        w.writerows(rows)


def main() -> int:
    parser = argparse.ArgumentParser(description="Pull Marketing Pro DNI attributed leads and extract landing pages.")
    parser.add_argument("--from", dest="from_value", help="Start date/time, e.g. 2026-08-01")
    parser.add_argument("--to", dest="to_value", help="End date/time, e.g. 2026-08-28")
    parser.add_argument("--days", type=int, default=30, help="If --from omitted, look back N days (default 30)")
    parser.add_argument("--page-size", type=int, default=100, help="ServiceTitan page size")
    parser.add_argument("--max-pages", type=int, default=100, help="Safety limit")
    parser.add_argument("--output", default="output", help="Output directory")
    parser.add_argument("--include-non-calls", action="store_true", help="Do not filter records identifiable as non-call leads")
    parser.add_argument("--extra-param", action="append", default=[], metavar="KEY=VALUE", help="Extra query parameter; repeatable")
    parser.add_argument("--mock", help="Use a local JSON payload instead of calling ServiceTitan")
    args = parser.parse_args()

    root = Path(__file__).resolve().parent
    load_dotenv(root / ".env")

    now = datetime.now(timezone.utc)
    to_utc = parse_dt(args.to_value) if args.to_value else utc_iso(now)
    from_utc = parse_dt(args.from_value) if args.from_value else utc_iso(now - timedelta(days=args.days))

    outdir = Path(args.output)
    if not outdir.is_absolute():
        outdir = root / outdir
    outdir.mkdir(parents=True, exist_ok=True)

    extra_params: Dict[str, str] = {}
    for item in args.extra_param:
        if "=" not in item:
            raise SystemExit(f"Bad --extra-param {item!r}; expected KEY=VALUE")
        k, v = item.split("=", 1)
        extra_params[k] = v

    if args.mock:
        payload = json.loads(Path(args.mock).read_text(encoding="utf-8"))
        records, _ = extract_records(payload)
    else:
        tenant = require_env("ST_TENANT_ID", "SERVICETITAN_TENANT_ID")
        client_id = require_env("ST_CLIENT_ID", "SERVICETITAN_CLIENT_ID")
        client_secret = require_env("ST_CLIENT_SECRET", "SERVICETITAN_CLIENT_SECRET")
        app_key = require_env("ST_APP_KEY", "SERVICETITAN_APP_KEY")
        environment = (os.getenv("ST_ENVIRONMENT") or os.getenv("SERVICETITAN_ENV") or "production").strip().lower()
        if environment not in {"production", "integration"}:
            raise SystemExit("ST_ENVIRONMENT must be production or integration")
        client = STClient(tenant, client_id, client_secret, app_key, environment)
        print(f"Pulling Marketing Ads attributed leads: {from_utc} -> {to_utc}")
        records = fetch_attributed_leads(client, from_utc, to_utc, args.page_size, args.max_pages, extra_params)

    (outdir / "attributed_leads_raw.json").write_text(json.dumps(records, indent=2, ensure_ascii=False), encoding="utf-8")

    flattened_rows: List[Dict[str, Any]] = [flatten(r) for r in records]
    write_csv(outdir / "attributed_leads_flat.csv", flattened_rows)

    focused: List[Dict[str, Any]] = []
    all_paths = Counter()
    url_fields = Counter()
    detected_call_count = 0
    unknown_type_count = 0

    for flat in flattened_rows:
        all_paths.update(flat.keys())
        call_state = is_call_record(flat)
        if call_state is True:
            detected_call_count += 1
        elif call_state is None:
            unknown_type_count += 1
        if call_state is False and not args.include_non_calls:
            continue

        landing, landing_field, urlish = find_landing_page(flat)
        for p, _ in urlish:
            url_fields[p] += 1

        focused.append({
            "lead_id": first_value(flat, ["leadId", "id", "attributedLeadId"]),
            "call_id": first_value(flat, ["callId", "phoneCallId", "telecomCallId"]),
            "created_on": first_value(flat, ["createdOn", "createdAt", "date", "timestamp", "leadCreatedOn"]),
            "lead_type": first_value(flat, ["leadType", "type", "sourceType", "attributionType", "conversionType"]),
            "campaign": first_value(flat, ["campaignName", "marketingCampaignName", "campaign"]),
            "source": first_value(flat, ["source", "sourceName", "marketingSource", "utmSource"]),
            "landing_page": landing,
            "landing_page_field": landing_field,
            "landing_page_verified_from_payload": bool(landing_field),
            "url_like_fields": " | ".join(f"{p}={v}" for p, v in urlish[:10]),
        })

    write_csv(outdir / "dni_landing_pages.csv", focused)

    summary_counter = Counter(
        row["landing_page"] for row in focused if row.get("landing_page")
    )
    summary = [
        {"landing_page": page, "lead_calls": count}
        for page, count in summary_counter.most_common()
    ]
    write_csv(outdir / "landing_page_summary.csv", summary)

    schema_lines = ["# All returned field paths", ""]
    schema_lines += [f"{count:6d}  {path}" for path, count in all_paths.most_common()]
    schema_lines += ["", "# URL-looking field paths", ""]
    schema_lines += [f"{count:6d}  {path}" for path, count in url_fields.most_common()]
    (outdir / "schema_paths.txt").write_text("\n".join(schema_lines) + "\n", encoding="utf-8")

    with_landing = sum(1 for r in focused if r.get("landing_page"))
    print("\n=== RESULT ===")
    print(f"Records returned: {len(records)}")
    print(f"Detected call records: {detected_call_count}")
    print(f"Records with unknown type: {unknown_type_count}")
    print(f"Rows exported to DNI file: {len(focused)}")
    print(f"Rows with verified landing-page field: {with_landing}")
    print(f"Output: {outdir}")

    if focused and with_landing == 0:
        print("\nIMPORTANT: ServiceTitan returned the attributed leads, but this payload did NOT contain a confidently identifiable landing-page field.")
        print("Open output/schema_paths.txt and attributed_leads_raw.json. The script intentionally refuses to substitute an arbitrary URL and call it a landing page.")
        return 2
    if not focused:
        print("\nNo matching records were returned for the selected window.")
        return 3
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except KeyboardInterrupt:
        raise SystemExit(130)
    except Exception as e:
        print(f"\nERROR: {e}", file=sys.stderr)
        raise SystemExit(1)
