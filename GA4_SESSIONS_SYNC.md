# Blog and Quiz GA4 Sessions Sync

`/api/ga4-sessions-sync` ranks live blog posts by GA4 **landing-page sessions** for
`/blogs/{slug}` over the last 30 days and writes one number per post to the
Airtable `Blogs` table (base "CMS - Mother"). Whalesync carries the field to
Webflow, where category pages sort on it to pick the featured article and the
next three.

Landing-page sessions count only visits that *start* on the post, so a post being
featured on a category page doesn't inflate its own score.

## Rules

- Only posts with `Webflow Status (⇄WF) = Active` and a slug are scored.
- GA4 paths are matched to posts by slug (case-insensitive, trailing slash and
  query string ignored). A post with no GA4 data scores 0.
- Posts published fewer than `GA4_SESSIONS_NEW_POST_DAYS` days ago (default: the
  lookback window, so 30) score at least the median of established posts, so new
  posts land mid-pack instead of last. Older posts already have a full window of
  data.
- Ties are ordered by newest publish date. Webflow lists should use Publish Date
  as their second sort key to match.
- Only records whose value changed are written.
- A live run refuses to write if GA4 returns zero blog sessions, so an outage
  can't wipe every post to 0.

## Quizzes

The same run scores quizzes: GA4 landing-page sessions for `/quizzes/{slug}`
over the same window, written to the Airtable `Quizzes` table (field
"GA4 Sessions (30d)", Webflow slug `ga4-sessions-30d`). Quizzes have no status or
publish date, so every quiz with a slug is scored and none gets the new-post
floor. Quizzes are written only when `GA4_QUIZ_SESSIONS_FIELD` is set, and are
skipped (without failing the blog write) if GA4 returns zero quiz sessions. A
quiz embedded in a blog post counts toward the post, not the quiz.

The dry run returns `unmatchedGa4Slugs`: blog paths with traffic that don't match
any Active post. These show slug mismatches or redirected posts. `unmatchedGa4QuizSlugs` does the same for quizzes.

## Auth

No Google key is stored. Vercel's OIDC token is exchanged through Workload
Identity Federation (GCP project "Google Ads API", pool and provider `vercel`)
for a 10-minute token that impersonates the `ga4-chatgpt` service account, which
has Viewer access on GA4 property 393300862. Only the `estimator` project in the
`matthew-callmothers-projects` team can use the pool.

## Environment

| Variable | Value |
|---|---|
| `GA4_PROPERTY_ID` | `393300862` |
| `GCP_PROJECT_NUMBER` | `79498718714` |
| `GCP_WORKLOAD_IDENTITY_POOL_ID` | `vercel` |
| `GCP_WORKLOAD_IDENTITY_POOL_PROVIDER_ID` | `vercel` |
| `GCP_SERVICE_ACCOUNT_EMAIL` | `ga4-chatgpt@bustling-psyche-511817-q9.iam.gserviceaccount.com` |
| `AIRTABLE_TOKEN` | Personal access token, records read/write on CMS - Mother only |
| `GA4_SESSIONS_FIELD` | Field ID of the Blogs Number field to write (`fldeKOTecytZbyodS`, "GA4 Sessions (30d)"; Webflow slug `ga4-sessions-30d`). Required for live writes. |
| `GA4_QUIZ_SESSIONS_FIELD` | Field ID of the Quizzes Number field (`fldOAgA7TtvzoYKQd`, "GA4 Sessions (30d)"). Unset = quizzes aren't written. |
| `GA4_SESSIONS_SYNC_DRY_RUN` | Defaults to dry run. Set `false` in Production to write. |
| `GA4_SESSIONS_LOOKBACK_DAYS` | Optional, default 30 (chosen Dec 9 so rankings move week to week). If you change it, rename the Airtable and Webflow fields to match. A dry run accepts `?days=N` (7–365) to compare windows. |
| `GA4_SESSIONS_NEW_POST_DAYS` | Optional, defaults to the lookback window |

The endpoint requires `CRON_SECRET`, except for GET on a protected Preview
deployment while dry run is on, or when `GA4_SESSIONS_PREVIEW_LIVE=true` is set
on Preview for a one-off live test (remove it afterwards). The Production cron runs Mondays at 11:23 UTC.
