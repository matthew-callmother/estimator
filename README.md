# Estimator

This repo now includes a Vercel serverless endpoint at `/api/bookings`.

The estimator submits the available contact and service-address data to that endpoint, and the endpoint can create a booking in ServiceTitan without exposing ServiceTitan credentials in browser code.

## Vercel setup

Add the environment variables from `.env.example` in your Vercel project settings.

Start with:

- `SERVICETITAN_ENV=integration`
- `SERVICETITAN_DRY_RUN=true`

After the payload looks right in Vercel logs, change dry run to `false`.

If the estimator script is hosted on the same Vercel project, submissions use `/api/bookings` automatically.

If the estimator script is embedded on Webflow, point the widget at both the estimator config and the Vercel endpoint:

```html
<script
  src="https://matthew-callmother.github.io/estimator/app.js"
  data-config-url="https://matthew-callmother.github.io/estimator/config.json"
  data-booking-endpoint="https://YOUR-VERCEL-PROJECT.vercel.app/api/bookings"
></script>
```

Future estimators can reuse the same `app.js` by changing only `data-config-url`.

You can also set `window.WH_ESTIMATOR_CONFIG_URL`, `window.WH_ESTIMATOR_MUNICIPALITIES_URL`, or `window.WH_ESTIMATOR_BOOKING_ENDPOINT` before loading `app.js`.

## ServiceTitan notes

The endpoint uses ServiceTitan OAuth client credentials and sends bookings to the CRM bookings API.

ServiceTitan's CRM docs note that bookings must be enabled/configured on the account before they appear for CSRs. This endpoint sends bookings through the tenant booking-provider route:

```txt
POST /crm/v2/tenant/{tenant_id}/booking-provider/{booking_provider}/bookings
```

Set `SERVICETITAN_TENANT_ID` to the tenant ID and `SERVICETITAN_BOOKING_PROVIDER` to the booking provider value, such as `85648468`.

The Vercel endpoint builds the ServiceTitan booking payload. It generates a unique `externalId`, maps phone and email into contacts, defaults country to `USA`, sets customer type to `Residential`, uses business unit `1357`, and sends confirmation email as `false`.

## Config notes

Each estimator config can include optional metadata:

```json
{
  "estimatorId": "water-heater",
  "serviceName": "Water heater estimate request",
  "defaultCountry": "United States",
  "campaign": "Website Water Heater Estimator",
  "campaignId": 111222333,
  "jobTypeId": 1234
}
```

Vercel remains the authority for ServiceTitan credentials and protected defaults. Config values are only used for safe lead metadata such as service name, campaign label, campaign ID, source, and job type.

## Pricing model

When `features.pricing` is enabled, answer choices can include pricing:

```json
{
  "label": "Attic",
  "pricing": {
    "exact": 650
  }
}
```

`exact` is the real internal estimate value. The customer-facing low/high range is display strategy, not core math.

Configs can generate the visible range from the exact total:

```json
{
  "pricing": {
    "range": {
      "low_multiplier": 0.9,
      "high_multiplier": 1.08,
      "round_to": 50,
      "force_generated": true
    }
  }
}
```

Existing configs that already provide `low` and `high` still work. By default the app can respect explicit ranges, but `force_generated: true` tells the app to ignore those values for display and generate the range from `exact`.

Estimators can also let the scored quiz result select the pricing formula. Add
top-level `pricing.models`, connect each result with `pricing_model`, and keep
answer-level pricing for modifiers such as access or permits. Optional
`pricing.starting_ranges` show typical project scopes before a result is known,
and `pricing.quote_answer_id` enables a below/within/above comparison without
using the customer's quote to change the estimate. Quizzes with pricing disabled
do not use any of this behavior.

For customers who already have a contractor quote, an optional structured quote
review can hide live pricing during the questions and produce a final review of
price position, diagnostic evidence, alternatives worth discussing, and a
personalized call checklist. See `quoteReview` in the config guide and the cast
iron quote review config for a complete example.

## Smart water shutoff

Webflow slug: `smart-water-shutoff`. Config: `smart-water-shutoff-quiz-config.json`.
Questions 1 and 3 each award one vote. Equal scores retain result order
(Phyn, Moen, Watts); no extra tie question. Question 5 allows Next without
selections via `min_selected: 0`. Name, email and ZIP unlock the result.
Only in-area visitors get the phone/address form. The default country is United States.
The hosted HTML uses the live booking endpoint; use mocked requests for QA.
Add `smart-water-shutoff` to the production Klaviyo quiz allowlist at launch.

## Funnel events

The browser queues estimator events in `window.dataLayer` even before Google
Tag Manager loads. It also dispatches the same payload as a
`wh-estimator-event` browser event. Events include:

- `estimator_loaded`, `estimator_cover_view`, and `estimator_start`
- `estimator_step_view`, `estimator_step_complete`, and `estimator_back`
- `estimator_answer` for preset choices, using config IDs only
- `estimator_result_view`, `estimator_cta_click`, and `estimator_form_start`
- `estimator_lead_checkpoint` and `estimator_lead_checkpoint_error`
- `estimator_submit_attempt`, `estimator_submit_success`, and `estimator_submit_error`
- `estimator_phone_click` and `estimator_restart`

These events include quiz, step and preset answer identifiers, not free text
or contact information. The event layer strips name, email, phone, address,
ZIP, answer data, attribution objects, page URLs, and `leadId` before an event
reaches `dataLayer`.

The normalized funnel parameters include quiz, step, result, lead stage,
service-area status, backend status, and progress. See
[`ANALYTICS_DASHBOARD.md`](ANALYTICS_DASHBOARD.md) for the GA4 custom fields and
the direct GA4 report command. Free-form answers and contact details stay out
of GA4.

## Email lifecycle

A result gate that collects name, email, and ZIP sends a provider-neutral
`quiz_email_captured` lifecycle event to Vercel. In-area and out-of-area contacts
both create this event; `serviceArea.status` identifies which path applies.

If the visitor later completes the phone/address form and ServiceTitan creates a
booking, Vercel creates a `booking_completed` lifecycle event with the same
stable `leadId` and the ServiceTitan booking ID. A failed ServiceTitan request
does not create a booking-complete event.

The email adapter is intentionally disabled by default:

```txt
EMAIL_LIFECYCLE_PROVIDER=disabled
```

While disabled, Vercel returns the normalized lifecycle object for testing but
makes no email-provider request. An opt-in Loops adapter can send one result
email from a published transactional template when a result-gate email is
captured, or after a completed booking if no earlier result email was delivered.
The template copy stays editable in Loops. It sends only result details and
does not add the recipient to a marketing audience. Sending requires
`EMAIL_LIFECYCLE_PROVIDER=loops`, `LOOPS_SEND_ENABLED=true`, `LOOPS_API_KEY`, and
`LOOPS_RESULT_TRANSACTIONAL_ID`; all are off/blank by default. Do not enable
sending until the template, consent language, sending domain, and endpoint
abuse protection are reviewed. Marketing nurture is still TBD.

### Klaviyo

Set `EMAIL_LIFECYCLE_PROVIDER=klaviyo`, `KLAVIYO_EVENTS_ENABLED=true`, and
`KLAVIYO_API_KEY` (a private key with `events:write`) on the server to enable
the direct integration. No Zapier step is required. The app posts
`Quiz Email Captured` and `Quiz Booking Completed` metrics with a shared
`lead_id`. A Klaviyo `202` means the event was accepted for processing, not
that an email was sent. ServiceTitan dry runs send neither Klaviyo metric.

Set `KLAVIYO_QUIZ_IDS` to a comma-separated list of quiz IDs to limit which
quizzes forward events. The initial rollout uses only
`tankless-cost-estimator`, not the separate `tankless-or-not` fit quiz.

Event fields include quiz and result IDs and titles, result copy, estimate
bounds when available, ZIP, service-area status, and allowlisted UTMs. The
email identifies the profile; no phone, address, raw answers, click IDs, or
full page URLs are forwarded. Creating an event does not subscribe anyone.

In Klaviyo, use the capture metric to trigger an editable result email.
Keep the requested result separate from opt-in marketing. For local nurture,
require marketing consent and `service_area_status=in_area`; use a profile
filter for zero `Quiz Booking Completed` events since entering the flow.
That filter only covers bookings that generate this metric; bookings made
outside the estimator need a separate signal. Keep the switch off until
the flow, sending domain, and public endpoint abuse protection are ready.

ServiceTitan receives only completed contact forms as Bookings. Existing lead
webhooks remain available for operational records and are not the email
marketing system. Dry-run responses preview the ServiceTitan booking request
without delivering it.

The local [slab leak quote review](slab-leak-quote-review.html) compares the
quoted method and quantity with [Mother's DFW slab leak cost guide](https://www.callmother.com/blogs/dallas-slab-leak-repair-cost-updated-guide).
It does not show a price judgment when the method or quantity is unknown.

## ServiceTitan marketing sync

Vercel exposes a protected `/api/marketing-sync` route and invokes it every day
at 11:17 UTC. The sync reuses the existing ServiceTitan credentials, pulls the
configured attribution lookback window, normalizes each lead, and uses stable
record keys so later job or estimate linkage updates the existing row instead
of creating a duplicate. It also pulls Sales v2 estimates for the same window.
Rows with a Job ID receive the largest sold estimate's ID, status, and subtotal.
Open and dismissed estimates are ignored. If sold estimates have equal subtotals,
the most recently sold or modified estimate wins.

The sync is deployed in dry-run mode until its Google Apps Script webhook is connected:

```txt
MARKETING_SYNC_DRY_RUN=true
MARKETING_SYNC_LOOKBACK_DAYS=45
MARKETING_SYNC_ESTIMATE_PAGE_SIZE=100
MARKETING_SYNC_ESTIMATE_MAX_PAGES=100
MARKETING_SYNC_SHEETS_PROVIDER=apps_script
GOOGLE_APPS_SCRIPT_WEBHOOK_URL=
GOOGLE_APPS_SCRIPT_WEBHOOK_SECRET=
```

The Apps Script source is in `google-apps-script/marketing-sync.js`. Add it to a
script project, then configure these script properties:

```txt
MARKETING_SYNC_SPREADSHEET_ID=1l98Jl23a4vk31Ze3yawwCi3P2Cgvk6iEA7pQaxWx0-w
MARKETING_SYNC_WEBHOOK_SECRET=<same value as Vercel>
```

Deploy the script as a web app that executes as the deploying user. Add the
resulting `/exec` URL to Vercel as `GOOGLE_APPS_SCRIPT_WEBHOOK_URL`. The Vercel
adapter sends one authenticated batch, follows Google's deployment redirect,
retries temporary failures, and rejects responses that do not explicitly report
success. Apps Script uses a write lock and stable record keys to prevent duplicate
or overlapping writes.

After a test write is verified, set `MARKETING_SYNC_DRY_RUN=false`. The sync
creates and maintains two tabs:

- `Attributed Leads`: one current row per stable ServiceTitan attribution record.
- `Sync Runs`: run time, polling window, fetched records, inserts, updates, and unchanged records.

The sync includes any call, booking, and job IDs present in the Marketing Ads
response. Estimate enrichment requires `Sales & Estimates -> Estimates (Read)`
on the ServiceTitan app. Job status and revenue remain reserved for later Jobs
and invoice enrichment after those API read permissions are enabled.

`service_account` remains available as an optional value for
`MARKETING_SYNC_SHEETS_PROVIDER`, but it requires
`GOOGLE_SERVICE_ACCOUNT_EMAIL` and `GOOGLE_SERVICE_ACCOUNT_PRIVATE_KEY`.
