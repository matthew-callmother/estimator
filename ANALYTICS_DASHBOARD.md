# Quiz Analytics Dashboard

Quiz events are sent to `window.dataLayer` for Google Tag Manager to forward to
GA4. The read-only report command uses the GA4 Data API directly, so an agent can
analyze the quiz in chat without Windsor or a second data store. Looker Studio
remains an optional shareable dashboard.

## GTM handoff

Use one custom event trigger matching `^estimator_.*` and one GA4 event tag
named `{{Event}}`. Do not also forward `wh-estimator-event` or reload the app from GTM.
Keep `estimator_id` as the integration key. `quiz_slug` matches the Webflow
`/quizzes/<slug>` path; elsewhere it falls back to the ID.
Map both plus `quiz_name` and `config_version`. Forward only parameters present
on the current event; previous dataLayer values can persist between events.

- Views and completions: step_id, step_type, step_number, step_total, progress_percent.
- Answer: step_id, question_id, answer_id (one per selected option on Next).
- Result: result_id, service_area_status.
- Checkpoints: lead_stage, service_area_status, backend_status, lifecycle_event.
- Submission: step_id, backend_status, lifecycle_event, service_area_status,
  dry_run, recorded_only, out_of_area. Errors: error_code and status_code when present.
- Other interactions: source, action, result_id, from_step_id, field_count,
  has_cover, pricing_enabled as applicable.

In Preview and DebugView, verify one load, one view per step entry, a revisit
on Back, a result-gate checkpoint and no booking for an out-of-area ZIP.
Count final forms using submit events, not step_complete. A revisit is not a
new visitor. Keep lead IDs, contact details, full URLs and raw answers out of GA4.

## Dashboard Pages

### 1. Funnel Overview

Use scorecards for:

- quiz loads: `estimator_loaded`
- quiz starts: `estimator_start`
- results viewed: `estimator_result_view`
- email checkpoints: `estimator_lead_checkpoint` where `lead_stage` is `result_gate`
- bookings completed: `estimator_submit_success` where `backend_status` is `created`

Add a funnel chart in that order. Add filters for date, `estimator_id`,
`quiz_name`, device category, session source/medium, campaign, result, and
`service_area_status`.

### 2. Question Drop-off

Build a table with:

- dimensions: `quiz_name`, `step_number`, `step_id`, `step_type`
- metric: event count for `estimator_step_view`
- comparison metric: event count for `estimator_step_complete`
- calculated completion rate: completed / viewed

Sort by quiz and step number. This shows the last question reached even when a
visitor never submits a form.

### 3. Leads And Results

Show email captures and completed bookings by:

- quiz and result
- in-area versus out-of-area
- channel, source/medium, and campaign
- device category

Do not add contact information or `leadId` to GA4 or Looker Studio.

### 4. Answer Choices

`estimator_answer` records one event per selected preset option when a question
is completed. It sends `question_id` and `answer_id` from the quiz config, not
free-form text or a contact field. Join those IDs to the config to display the
question and option labels. A visitor who goes back and completes a step again
can create another answer event, so these are choice event counts, not unique
people. Numeric slider values and free-form form answers are not sent to GA4.

## GA4 Custom Definitions

Create event-scoped custom dimensions for:

- `estimator_id`
- `quiz_name`
- `config_version`
- `step_id`
- `step_type`
- `question_id`
- `answer_id`
- `result_id`
- `lead_stage`
- `lifecycle_event`
- `service_area_status`
- `backend_status`
- `error_code`
- `source`
- `action`

Create event-scoped custom metrics for:

- `step_number`
- `step_total`
- `progress_percent`
- `status_code`

Mark the email checkpoint and successful booking conditions as key events after
GTM and GA4 are verified.

## Direct GA4 Report

Set `GA4_PROPERTY_ID` to the numeric property ID and supply a short-lived
`GA4_ACCESS_TOKEN` with `analytics.readonly` permission in the local shell.
Never commit either value. Then run:

```powershell
npm.cmd run report:quiz -- tankless-or-not-quiz-config.json 30daysAgo today
```

The JSON report includes starts, result views, email captures, completed
bookings, views and completions by step, top preset answers, and result counts.
It labels IDs from the supplied config. The token acquisition/refresh flow and
live property connection are not configured yet. The report will fail clearly
if GTM has not forwarded the events or the custom dimensions above are missing.
Event counts are not a session-sequenced funnel; a formal GA4 funnel exploration
can be added after live validation.

## How To View It

1. In GA4, confirm the estimator events appear under Reports > Engagement > Events.
2. Create the custom definitions above in Admin > Data display > Custom definitions.
3. Use the direct report command above for in-chat analysis.
4. Optionally connect the property to Looker Studio for a team dashboard.

The code supplies the event stream and schema. Live verification and report
access require the company's GA4 property and authorization.
