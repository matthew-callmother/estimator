# Quiz Question System PRD

**Status:** Proposed
**Scope:** Browser quiz/estimator question system
**Audience:** Engineers, quiz authors, dashboard agents, and models testing or extending the quiz app
**Last updated:** 2026-12-10

## 1. Summary

The quiz app is a configuration-driven browser application. Quiz configs define questions, answer choices, branching, scores, results, images, forms, and optional pricing or service-area behavior. `app.js` renders the config and owns navigation, scoring, analytics, lead checkpoints, and booking submission.

The current system works, but content, presentation, routing, scoring, and operational behavior are close enough together that new quiz variations can become harder to reason about. The next iteration should make those responsibilities clearer without creating a second quiz framework.

The central design decision is:

> Keep a small set of question types. Add an explicit presentation layer instead of creating new question types for visual cards, dropdowns, segmented buttons, or image choices.

## 2. Product Problem

Quiz builders need to create several kinds of questions:

- A normal question with text choices
- A short Yes / No / Not sure question
- A compact group of related questions on one screen
- A discrete numeric slider
- A question where the image is essential to understanding the choices
- A form for contact, ZIP, or address data

Today, most of this is supported, but image behavior is inferred from whether an option has an `image_url`. That is too implicit. An image may be decorative in one question and essential in another, yet both can receive the same layout.

The water-heater quiz makes this concrete: gas, electric, and tankless should be visually recognizable choices, while symptom questions should remain compact text choices. The first screen should identify the heater before the symptom path is interpreted.

## 3. Goals

1. Make quiz configs easy for humans and models to author correctly.
2. Keep question types limited and predictable.
3. Separate question meaning from visual presentation.
4. Make branching paths easy to trace and test.
5. Keep scoring independent from display and navigation.
6. Preserve existing configs without requiring a migration.
7. Make image-choice questions accessible, responsive, and explicit.
8. Keep analytics stable and free of customer answers or PII.
9. Give future models enough structure to test a quiz without reading every renderer detail.

## 4. Non-goals

- Do not build a CMS.
- Do not create a drag-and-drop quiz builder.
- Do not add arbitrary CSS or JavaScript inside quiz JSON.
- Do not make every answer choice a branching state machine.
- Do not move pricing, ServiceTitan, or email logic into quiz configs.
- Do not expose free-form answers or contact data to GA4.
- Do not replace the existing config format in one rewrite.

## 5. Current State

### 5.1 Runtime architecture

```text
Quiz HTML shell
  -> app.js
    -> config.json
    -> renders the current question
    -> stores answers in browser state
    -> computes score and result
    -> sends anonymous funnel events
    -> sends lead checkpoint / booking payloads through Vercel
```

The app supports:

- `single_select`
- `multi_select`
- `slider`
- `question_group`
- `form`
- Result gates and booking forms
- ZIP/service-area filtering
- Optional pricing and permit lookup
- Weighted results and tie-breakers
- Question and answer images
- Answer tooltips
- ServiceTitan bookings for completed contact forms

### 5.2 Current config responsibilities

Questions currently mix several kinds of information in one object:

- Customer-facing copy: `title`, `subtitle`, `label`
- Input behavior: `type`, `min_selected`, `max_selected`, `required`
- Navigation: `next` and option-level `next`
- Scoring: `scores`, `result_strategy`
- Visual hints: `image_url`, `control`, `layout`
- Pricing hints: answer-level pricing

This is workable, but it makes a question difficult to inspect as a single product decision. A model can accidentally change the path while only trying to change wording.

### 5.3 Current rendering behavior

- Standalone single and multi-select questions use answer-choice cards.
- If options have images, the app currently adds a generic image-card treatment automatically.
- Question groups use a group container with rows, grids, selects, or segmented controls.
- Grouped single-select items currently use the group's control style; they do not have a first-class item-level visual layout.
- Image choices and text choices are therefore not fully explicit in the config.

### 5.4 Current navigation behavior

- `start` identifies the first question.
- A question can define a default `next`.
- A standalone option can override the next destination with its own `next`.
- A final scored question can use `$winning_result`.
- The app stores history to support Back.
- Grouped items should not branch individually; the group owns the path.

### 5.5 Current scoring behavior

```text
answers -> answer scores -> result totals -> winning result -> result screen
```

Scoring is currently read from answer choices. Neutral answers use explicit zeroes. Ties are resolved using result priority and tie-breaker copy.

### 5.6 Current analytics behavior

The app records anonymous events such as:

- `estimator_loaded`
- `estimator_step_view`
- `estimator_step_complete`
- `estimator_answer`
- `estimator_result_view`
- lead checkpoint and submission events

Answer events use config IDs, not answer text or personal data. This behavior must remain intact.

## 6. Recommended Future State

### 6.1 Keep five question types

Do not add separate types for image cards, dropdowns, segmented buttons, or question groups with pictures.

Keep:

```text
single_select
multi_select
slider
question_group
form
```

The type answers: “What kind of answer is this?”

Presentation answers: “How should this answer be shown?”

### 6.2 Add explicit presentation settings

Use a small, validated presentation object or `layout` field. The first implementation can support these modes:

```text
stacked       Default text-choice cards
segmented     Short visible choices such as Yes / No / Not sure
select        Compact dropdown
image_grid    Images are essential to understanding the choices
```

Example:

```json
{
  "id": "heater_type",
  "type": "single_select",
  "title": "What kind of water heater do you have?",
  "subtitle": "Choose the one that looks most like yours.",
  "layout": "image_grid",
  "options": [
    {
      "value": "gas_tank",
      "label": "Gas tank",
      "image_url": "/assets/water-heater/gas-tank.webp",
      "image_alt": "Tank water heater with a gas line and pilot area"
    },
    {
      "value": "electric_tank",
      "label": "Electric tank",
      "image_url": "/assets/water-heater/electric-tank.webp",
      "image_alt": "Tank water heater connected to an electrical circuit"
    },
    {
      "value": "tankless",
      "label": "Tankless",
      "image_url": "/assets/water-heater/tankless.webp",
      "image_alt": "Wall-mounted tankless water heater"
    },
    {
      "value": "not_sure",
      "label": "I'm not sure"
    }
  ]
}
```

The app should not infer `image_grid` merely because an option has an image. Images can remain decorative when the config uses `stacked`.

### 6.3 Support item-level presentation inside groups

The existing `question_group` is useful for reducing steps. It should remain a container, not become a new question type for every layout.

Recommended rule:

- Group-level `layout` controls the default arrangement.
- An item-level `layout` overrides the group default.
- Grouped items still do not branch individually.

This supports a compact first screen such as:

```text
What kind of water heater do you have?
[visual image choices]

About how old is it?
[compact segmented choices]
```

If mixed layouts create too much renderer complexity, the fallback is a standalone `heater_type` image question followed by the existing compact detail group. The product requirement is the visual distinction, not a specific implementation shape.

### 6.4 Presentation rules for image choices

`image_grid` should:

- Use a stable card size and aspect ratio.
- Show the image above the short label.
- Use `object-fit: contain` when the whole object matters.
- Show a strong selected border and accessible selected state.
- Work with keyboard navigation and screen readers.
- Keep “I'm not sure” as a normal text choice when it has no useful image.
- Avoid long descriptions inside image cards.
- Support one, two, three, or four choices without layout jumps.
- Keep all choices reachable on small screens.

`stacked` should remain the default for symptom questions and options that need explanatory text.

### 6.5 Diagnostic flow rule

When equipment type changes the likely diagnosis, ask equipment type before interpreting symptoms.

For the water-heater quiz:

```text
Heater type / age
  -> main problem
    -> common hot-water or leak follow-up
      -> warning signs
        -> result
```

The next iteration may add type-specific follow-ups:

- Gas: “Can the pilot light?” / “Does it stay lit?”
- Electric: “Does the breaker keep tripping?”
- Tankless: “Does it show an error code?”

Only add those branches when they change the result or the recommended next action. Do not ask type-specific questions merely because the app can.

### 6.6 “Something else” rule

Every major symptom question should have a safe escape route when the listed choices do not fit.

Recommended behavior:

- Label: `Something else / not listed` or `None of these`
- Score toward `needs_inspection` unless there is a clear alternate result
- Route to one less-common-symptoms question when a useful follow-up exists
- Never force an unfamiliar symptom into a confident diagnosis

Use one fallback path, not a chain of increasingly obscure questions.

## 7. Simplifications To Make Now

### Keep

- The five existing question types
- Explicit answer IDs
- Explicit scores for every result
- One owner for each branch path
- `question_group` for compact, related answers
- Existing analytics event names
- Existing lead and booking behavior

### Simplify

- Use one explicit `layout` vocabulary instead of many one-off visual flags.
- Keep branching on standalone questions; keep grouped options non-branching.
- Keep scoring in `scores`; do not encode diagnosis logic in CSS or labels.
- Keep result selection in the scoring layer; do not let display layout choose results.
- Treat images as assets with `image_url` and `image_alt`; do not embed large base64 images in configs.
- Prefer one “something else” route over many special-case paths.

### Avoid

- A new question type called `image_question`.
- Arbitrary class names in quiz JSON.
- Per-quiz CSS selectors for basic layouts.
- Hidden scoring in `next` destinations.
- Automatic layout changes based only on image presence.
- Requiring quiz authors to understand renderer internals.

## 8. Suggested Implementation Plan

### Phase 1: Contract and validation

1. Document the allowed `layout` values.
2. Add config validation for unknown layouts.
3. Preserve the default behavior when `layout` is absent.
4. Add `image_alt` support with a useful fallback from the option label.

### Phase 2: Renderer

1. Extract or share the option-choice rendering logic used by standalone questions and grouped items.
2. Add `image_grid` as an explicit renderer mode.
3. Allow item-level layout overrides in `question_group`.
4. Keep existing stacked, select, and segmented output unchanged.
5. Verify keyboard, focus, selected state, and mobile behavior.

### Phase 3: Water-heater quiz

1. Keep heater type and age at the front of the flow.
2. Use `image_grid` for heater type.
3. Use compact segmented choices for heater age.
4. Keep symptom questions stacked and short.
5. Keep the less-common-symptom fallback.
6. Add generated image assets only after the layout is approved.

### Phase 4: Tests and documentation

1. Add config tests for valid and invalid layouts.
2. Add a route traversal test that detects loops and missing targets.
3. Add renderer tests for each presentation mode.
4. Add a backwards-compatibility test for configs without layout fields.
5. Update `QUIZ_CONFIG_GUIDE.md` with examples and authoring rules.
6. Test the water-heater quiz locally at the existing preview URL.

## 9. Test Matrix For Other Models

Each model testing a quiz should report the following:

### Config checks

- Does `start` exist?
- Does every `next` target exist?
- Are question IDs and result IDs unique?
- Are all layouts in the allowed vocabulary?
- Does every option used for a visual choice have an `image_alt` or safe fallback?
- Do scored answers use explicit result IDs and zeroes?

### Flow checks

- Can the user reach a result from every answer path?
- Does any answer loop back to an already completed question unexpectedly?
- Does Back return to the previous visible step?
- Does “Something else / not listed” reach a useful fallback?
- Does an out-of-area result stop before booking details?

### Presentation checks

- Does the default config look the same when no layout is specified?
- Does `image_grid` display a stable grid on desktop and mobile?
- Are image choices understandable without relying on color alone?
- Can a keyboard user select every option?
- Is the selected state visible and announced?
- Does a text-only “I'm not sure” option fit naturally with image choices?

### Analytics checks

- Is a step view emitted once per visible step?
- Is an answer event emitted with question and answer IDs?
- Are result and completion events still emitted?
- Does no event include name, email, phone, address, ZIP, free-form answers, attribution objects, or `leadId`?

### Lead checks

- Does the result gate still collect name, email, and ZIP?
- Do in-area completed forms still create one ServiceTitan booking?
- Does an out-of-area contact avoid booking creation?
- Does a failed booking avoid `booking_completed`?

## 10. Acceptance Criteria

The question-system update is ready when:

- Existing configs pass unchanged without adding layout fields.
- The water-heater config starts with heater type and age.
- Heater type can use an explicit image grid.
- Symptom questions remain simple stacked choices.
- Grouped questions can use a visual item plus a compact text item, or the fallback standalone flow is used.
- Every path reaches a result or an intentional lead checkpoint.
- No new PII enters GA4.
- `npm.cmd run test:configs` passes.
- `npm.cmd run check` passes.
- A local desktop and mobile pass confirms no clipping, overlap, or unreachable choices.

## 11. Open Decisions

1. Should the water-heater first screen use a mixed `question_group`, or should heater type and age be two sequential steps?
2. Should the heater visuals be real product photos, simplified diagrams, or generated illustrations?
3. Should “Not sure” appear in the same image grid or in a separate text fallback row?
4. Which type-specific follow-up questions materially change the result enough to justify adding them?
5. Should `layout` remain a string for v1, or become a small `presentation` object when image ratio and columns need authoring control?

The recommended default is to start with a string `layout` and only introduce a presentation object if real quizzes need more than the four supported modes.

