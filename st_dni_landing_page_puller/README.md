# ServiceTitan Marketing Pro DNI Landing Page Puller

**Purpose:** pull Marketing Pro / Marketing Ads attributed leads from ServiceTitan and determine whether the public API payload contains the landing page captured by ServiceTitan's DNI web-session attribution.

## Why this exists

ServiceTitan Marketing Pro Ads uses Dynamic Number Insertion (DNI) on the website and its UI exposes attributed inbound calls. ServiceTitan's public Marketing Ads v2 API documents a `GET attributed-leads` endpoint. This utility pulls that endpoint and refuses to claim a landing page unless the returned payload actually contains a landing/page URL field.

That last part matters: a successful API request is not proof that the landing-page field is exposed by the public API.

## Setup

1. In the ServiceTitan Developer Portal, use a private/internal app for your tenant.
2. Give the app the **Marketing Ads attributed-leads read** permission if it is available in your tenant/app scope list.
3. Get the tenant-specific Client ID + Client Secret and the app's App Key.
4. Copy `.env.example` to `.env` and fill it out for local use. Vercel variables
   marked Sensitive cannot be pulled to a local file.
5. On Windows, double-click `run_windows.bat`.

The dependency-free Node runner works on this project's existing Node runtime:

```bash
node st_dni_pull.js --days 30
```

The original Python runner remains available:

```bash
pip install -r requirements.txt
python st_dni_pull.py --days 30
```

Both runners accept either the short `ST_*` variable names shown in
`.env.example` or the estimator project's existing `SERVICETITAN_*` names.

### Run with existing Vercel credentials

The included `vercel.json` runs the probe during a Preview build, where Vercel
injects the existing Sensitive credentials without exposing them locally. Link
this folder to the existing `estimator` project and create a Preview deployment:

```bash
vercel link --project estimator
vercel deploy
```

The build logs print record counts, verified landing-page field paths, and all
URL-like field paths. Raw API records are written only to the temporary build
filesystem and are not included in the published `public/` directory.

The ServiceTitan app must have **Marketing Ads -> Attributed Leads (Read)**.
OAuth can succeed while this endpoint still returns `403` when that operation
scope is missing.

Specific window:

```bash
python st_dni_pull.py --from 2026-08-01 --to 2026-08-28
```

## Output

The `output/` folder contains:

- `attributed_leads_raw.json` — untouched records returned by ST.
- `attributed_leads_flat.csv` — every returned nested field flattened to columns.
- `dni_landing_pages.csv` — focused call/lead export with detected landing page.
- `landing_page_summary.csv` — count of attributed leads/calls by landing page.
- `schema_paths.txt` — every field path plus every URL-looking field path returned by ST.

## Important behavior

If ServiceTitan returns attributed leads but the API payload does **not** expose a recognizable landing-page field, the program exits with code `2` and says so. It does not silently substitute a ServiceTitan lead URL, recording URL, or another arbitrary URL.

That gives us a definitive next step: use the raw payload/schema to either map the tenant's actual field name, or conclude that the Marketing Pro UI has data the public API is not returning.

## ServiceTitan endpoints used

OAuth:

`POST https://auth.servicetitan.io/connect/token`

Marketing Ads attributed leads:

`GET https://api.servicetitan.io/marketingads/v2/tenant/{tenant}/attributed-leads`

Headers:

- `Authorization: Bearer <access token>`
- `ST-App-Key: <app key>`

The code defaults to `fromUtc`, `toUtc`, `page`, `pageSize`, and `includeTotal`, consistent with the current Marketing Ads v2 API family. If the Attributed Leads contract for your tenant returns a validation error with a different required query parameter, the entire ServiceTitan validation response is printed rather than hidden.

You can add query parameters without editing code:

```bash
python st_dni_pull.py --days 30 --extra-param key=value
```

## Test without ServiceTitan credentials

```bash
python st_dni_pull.py --mock sample_attributed_leads.json
```
