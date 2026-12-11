# Quiz Config Guide

This guide is for writing quiz outlines that can be turned into JSON configs for the estimator/quiz app.

## What A Quiz Does

Quizzes show results. That is their core function.

A quiz asks the customer questions, scores their answers, and then shows the result that best matches those answers.

The center of the app is:

```txt
Questions -> Answer Scores -> Result
```

Everything else is optional machinery:

- ZIP code screening checks whether we serve the customer.
- Result gates can collect name, email, and ZIP before revealing the result.
- Lead capture collects contact and address details.
- ServiceTitan submission sends the lead to the booking workflow.
- Pricing turns the quiz into an estimator.
- Permit lookup adds local-code or municipality context.
- Recommendations may eventually connect quiz results to products.

For humans writing quizzes, start with the result you want the customer to see. Then work backwards into the questions and scores.

## The Three Building Blocks

Every quiz starts with three core pieces.

### 1. Results

Results are the possible outcomes a customer can get.

Examples:

- "Tankless may be a good fit"
- "A standard tank is probably better"
- "Either option could work, but we recommend a standard tank"
- "You may need a technician to inspect first"

Good results should feel:

- clear
- honest
- useful
- decisive enough to build trust

Write result copy like you are explaining the recommendation to a real customer.

### 2. Questions

Questions collect the information needed to choose a result.

Core questions affect the customer's result. These should usually be scored.

Helper questions collect information but do not affect the result. These usually should not be scored.

Helper questions include:

- name
- phone
- email
- address
- ZIP code screening
- tracking fields
- technician notes
- operational details

### 3. Scores

Scores are how answer choices push the customer toward a result.

For core quiz questions, every answer should usually add score toward one or more results. If an answer is neutral, give it an explicit score of `0`. That makes it clear the answer was intentionally neutral instead of accidentally unscored.

```json
{
  "value": "not_sure",
  "label": "I'm not sure",
  "scores": {
    "tankless_fit": 0,
    "standard_tank_fit": 0
  },
  "next": "followup_question"
}
```

Some answers can also branch to different follow-up questions. Branching and scoring can happen at the same time.

```json
{
  "value": "no_gas_service",
  "label": "No gas service",
  "scores": {
    "standard_tank_fit": 1,
    "tankless_fit": 0
  },
  "next": "electric_questions"
}
```

## Recommended Writing Process

Use this process before thinking about JSON.

1. Write the quiz goal.
2. Write the possible results.
3. Decide what each result means in plain English.
4. Write the core questions.
5. Score every core answer.
6. Add branches only where a question needs a different follow-up path.
7. Give every result a tie priority and tie-breaker reason.
8. Decide whether the quiz needs optional features like ZIP screening, lead capture, pricing, or permit lookup.
9. Ask ChatGPT to convert the outline into JSON using this guide.
10. Test the JSON with the app.
11. Run the quiz photo image generation workflow to create a cover image and one image per result.
12. Add the generated `image_url` values to the config before publishing.

## Google Doc Template

Use this structure when writing a quiz in a Google Doc.

```txt
Quiz Name:

Goal:

Features Needed:
- Simple result quiz / ZIP filter / estimate
- Needs lead capture? yes/no
- Needs ServiceTitan? yes/no
- Needs pricing? yes/no
- Needs permit lookup? yes/no

Results:
1. result_id
   Title:
   Message:

2. result_id
   Title:
   Message:

Tie-Breakers:
- For each result, write:
  - Tie priority:
  - Tie-breaker reason:

Questions:
1. Question title
   Subtitle:
   Type: single select / multi select
   Image URL, if any:

   Answer:
   - Label:
   - Tooltip:
   - Image URL, if any:
   - Scores:
   - Next question:

2. Question title
   ...

Lead Capture:
- Name required?
- Phone required?
- Email required?
- Address required?

Out-of-Area Message, if needed:
```

This format is easier for non-engineers to write and easier for ChatGPT to convert.

## Quiz Types

Most quizzes fall into one of three buckets.

### 1. Simple Quiz

A simple quiz asks questions, scores the answers, and shows a result. It does not need pricing, permit lookup, ZIP filtering, or ServiceTitan submission.

Use this for:

- education quizzes
- "which option is right for me?" quizzes
- blog/page engagement quizzes
- quizzes where the user does not need to submit contact info

Typical features:

```json
"features": {
  "pricing": false,
  "permitLookup": false,
  "serviceAreaFilter": false,
  "serviceTitanBooking": false,
  "recommendations": false
}
```

Simple does not mean unweighted. Many simple quizzes should use weighted results, especially when the quiz uses `multi_select` questions or when several answers should influence the final recommendation.

### 2. ZIP Code Filter Quiz

A ZIP code filter quiz asks questions, collects a light result gate, shows the quiz result to everyone, and then only asks in-area users for booking/contact details.

Use this for:

- lead capture quizzes
- service availability quizzes
- quizzes that should only create ServiceTitan leads inside approved ZIP codes

Typical features:

```json
"features": {
  "pricing": false,
  "permitLookup": false,
  "serviceAreaFilter": true,
  "serviceTitanBooking": true,
  "recommendations": false
}
```

Best current funnel:

```txt
Quiz questions
-> result gate: name + email + ZIP
-> show result to everyone
-> if in area: phone + service address
-> ServiceTitan
-> if out of area: useful result + out-of-area guidance
```

The quiz should collect `addr_zip` in the result gate. The app checks the shared `service-area.json` list. If the ZIP is not approved, the user still sees their result, but the app does not ask for phone/address and does not send the lead to ServiceTitan.

### 3. Estimate Quiz

An estimate quiz asks questions, calculates pricing, may run permit/local-code logic, and submits a lead package to ServiceTitan.

Use this for:

- water heater estimates
- service estimates
- quote calculators
- flows where the price range is the main user value

Typical features:

```json
"features": {
  "pricing": true,
  "permitLookup": true,
  "serviceAreaFilter": false,
  "serviceTitanBooking": true,
  "recommendations": false
}
```

Estimate quizzes need more careful configuration because answer choices may affect score, price, permit requirements, result language, and the final ServiceTitan summary.

## Results And Scoring

Most quiz results should be scored. Core answer choices add points toward one or more results, and the app shows the highest-scoring result.

Example answer score:

```json
{
  "value": "unlimited_hot_water",
  "label": "Unlimited hot water",
  "scores": {
    "tankless_fit": 2,
    "standard_tank_fit": 0
  }
}
```

Another answer might add points in the other direction:

```json
{
  "value": "lowest_upfront_cost",
  "label": "Lowest upfront cost",
  "scores": {
    "tankless_fit": 0,
    "standard_tank_fit": 2
  }
}
```

To send the user to the highest-scoring result, put this on the final scoring question:

```json
{
  "id": "current_setup",
  "type": "single_select",
  "title": "What do you currently have?",
  "result_strategy": "highest_score",
  "next": "$winning_result",
  "options": []
}
```

### Result Definitions

Results live in the top-level `results` list.

```json
"results": [
  {
    "id": "tankless_fit",
    "title": "Tankless may be a good fit",
    "message": "Based on your answers, a tankless water heater may fit your goals.",
    "next_label": "Request Follow-Up",
    "next": "lead_capture"
  },
  {
    "id": "standard_tank_fit",
    "title": "A standard tank may be the better fit",
    "message": "Based on your answers, a standard tank may be simpler and more cost-effective.",
    "next_label": "Request Follow-Up",
    "next": "lead_capture"
  }
]
```

### Tied Results

If two or more results have the same highest score, the app treats that as a tie.

Tie-breaking belongs on the result itself.

Every result should include:

- `tie_priority`: required authoring field. Higher wins when tied.
- `tie_breaker_reason`: required authoring field. Customer-facing explanation shown when this result wins because of a tie.

```json
"results": [
  {
    "id": "tankless_fit",
    "title": "Tankless may be a good fit",
    "message": "Based on your answers, tankless may match your priorities.",
    "tie_priority": 10,
    "tie_breaker_reason": "Both could work, but we recommend tankless when long-term performance and unlimited hot water matter more than upfront cost."
  },
  {
    "id": "standard_tank_fit",
    "title": "A standard tank may be the better fit",
    "message": "Based on your answers, a standard tank may be simpler.",
    "tie_priority": 20,
    "tie_breaker_reason": "Both could work, but we recommend a standard tank because it usually has the lower upfront cost."
  }
]
```

When scores tie, the app chooses the tied result with the highest `tie_priority`. If tied results have the same priority, the app falls back to the first tied result listed in `results`.

### Scoring Guidelines

Keep scoring simple:

- use `0`, `1`, `2`, or `3` for most answers
- score every core answer
- use explicit `0` for neutral answers
- use branches when an answer needs a different follow-up path
- give every result a `tie_priority` instead of trying to make ties mathematically impossible

If the scoring needs a spreadsheet to understand, the quiz is probably overcomplicated.

Sliders can also contribute result scores when the selected quantity changes the
likely outcome:

```json
{
  "id": "affected_length",
  "type": "slider",
  "min": 5,
  "max": 120,
  "step": 5,
  "score_ranges": [
    { "min": 5, "max": 15, "scores": { "spot_repair": 6 } },
    { "min": 20, "max": 50, "scores": { "partial_repipe": 6 } },
    { "min": 55, "max": 120, "scores": { "full_repipe": 7 } }
  ]
}
```

## Question Types

### Single Select

Use `single_select` when the customer picks one answer from a list.

Use it when answers are mutually exclusive, like:

- tank vs. tankless
- garage vs. attic
- yes vs. no
- 1-2 people vs. 3-4 people vs. 5+ people

```json
{
  "id": "home_size",
  "type": "single_select",
  "title": "How many people live in your home?",
  "subtitle": "This helps estimate hot water demand.",
  "options": [
    {
      "value": "one_two",
      "label": "1-2 people",
      "scores": {
        "standard_tank_fit": 1,
        "tankless_fit": 0
      },
      "next": "current_setup"
    }
  ]
}
```

### Multi Select

Use `multi_select` when the customer can pick more than one answer.

Use it when multiple things can be true at once, like:

- priorities
- symptoms
- add-ons
- preferences

```json
{
  "id": "priorities",
  "type": "multi_select",
  "title": "What's most important to you?",
  "subtitle": "Choose up to 2.",
  "min_selected": 1,
  "max_selected": 2,
  "options": [
    {
      "value": "lower_upfront_cost",
      "label": "Lower upfront cost",
      "tooltip": "You want the simplest option with the lowest install cost.",
      "scores": {
        "standard_tank_fit": 2,
        "tankless_fit": 0
      }
    },
    {
      "value": "long_term_savings",
      "label": "Long-term savings",
      "tooltip": "You care more about efficiency over time.",
      "scores": {
        "standard_tank_fit": 0,
        "tankless_fit": 2
      }
    }
  ],
  "next": "home_size"
}
```

For multi-select questions, prefer putting `next` on the question itself, not on each answer. That keeps the path clear after the user chooses several options.

### Slider

Use `slider` when the customer should choose a discrete number from a controlled range.

Use it for estimator-style inputs like:

- feet of pipe being replaced
- number of fixtures
- number of rooms
- number of panels
- quantity of add-ons

Sliders are discrete, not continuous. The `step` controls the allowed increments.

```json
{
  "id": "feet_replaced",
  "type": "slider",
  "title": "How many feet are being replaced?",
  "subtitle": "A rough estimate is fine.",
  "label": "Pipe length",
  "min": 10,
  "max": 120,
  "step": 5,
  "default": 40,
  "unit": "ft",
  "pricing": {
    "exact_per_unit": 125
  },
  "next": "next_question"
}
```

Slider pricing is generic:

- `exact_per_unit`: multiplies the selected slider value by this amount.

When the customer may not know the quantity, a slider can require an explicit
choice and offer an unknown option:

```json
{
  "type": "slider",
  "min": 5,
  "max": 150,
  "step": 5,
  "default": 40,
  "allow_unknown": true,
  "unknown_value": "unknown",
  "unknown_label": "The quote doesn't list footage / I don't know",
  "require_interaction": true
}
```

`require_interaction` prevents the default slider position from silently
becoming the customer's answer. The customer must move the slider, use a
stepper, or select the unknown option.
- `base_exact`: optional fixed amount added before the per-unit math.

Example:

```json
"pricing": {
  "base_exact": 500,
  "exact_per_unit": 125
}
```

If the customer selects `40 ft`, the exact estimate contribution is:

```txt
500 + (40 * 125) = 5500
```

Slider answers are included in the readable quiz answer summary using the configured `unit`.

### Grouped questions

Use `question_group` to collect several short, related answers on one screen.
The whole group counts as one progress step and uses one Next button. This is
useful for compact property details or other supporting information that does
not deserve a separate page for every answer.

```json
{
  "id": "property_details",
  "type": "question_group",
  "title": "A couple details about your home",
  "items": [
    {
      "id": "property_age",
      "type": "single_select",
      "label": "About when was your home built?",
      "required": true,
      "options": [
        { "value": "before_1960", "label": "Before 1960" },
        { "value": "1960_1979", "label": "1960-1979" },
        { "value": "not_sure", "label": "I'm not sure" }
      ]
    },
    {
      "id": "foundation_type",
      "type": "single_select",
      "label": "What type of foundation does your home have?",
      "required": true,
      "options": [
        { "value": "concrete_slab", "label": "Concrete slab" },
        { "value": "pier_and_beam", "label": "Pier and beam / crawlspace" },
        { "value": "not_sure", "label": "I'm not sure" }
      ]
    }
  ],
  "next": "next_step"
}
```

Grouped items currently support `single_select` and ordinary typed field types
such as `text`, `number`, `email`, and `phone`. Each item stores its answer under
its own `id`, appears separately in the readable lead summary, and can be used
in scoring or conditional result rules. Items are required unless they explicitly
set `"required": false`. Keep branching on the group itself;
grouped answer options should not define their own `next` destinations.

Add `"layout": "rows"` when a group has several items. On desktop, each item
label sits beside a compact option grid; on smaller screens the items stack.
Add `"control": "select"` when the options should use compact dropdown menus
instead of displaying every answer at once. This works especially well for a
page containing several short Yes / No / Not sure questions.
Use `"control": "segmented"` for very short choices such as Yes / No / Don't
know when the answers should remain visible as compact buttons.

### Form

Use `form` to collect ZIP code, contact info, address, or other typed answers.

Form fields are usually helper data, not scoring data.

```json
{
  "id": "zip_screen",
  "type": "form",
  "title": "What's your ZIP code?",
  "subtitle": "We will check whether this quiz is available in your area.",
  "fields": [
    {
      "id": "addr_zip",
      "label": "ZIP code",
      "input_type": "text",
      "required": true,
      "placeholder": "75034",
      "autocomplete": "postal-code",
      "pattern": "^\\d{5}(-\\d{4})?$",
      "pattern_msg": "Use a 5-digit ZIP"
    }
  ],
  "next_label": "Check Area",
  "next": "lead_capture"
}
```

Common field settings:

- `id`: where this answer is stored
- `label`: visible field label
- `input_type`: usually `text`, `tel`, `email`, or `textarea`
- `required`: `true` or `false`
- `placeholder`: lighter sample text
- `autocomplete`: browser autofill hint
- `pattern`: optional validation rule
- `pattern_msg`: error message when the pattern fails

## Flow And Branching

Every question can point to the next question.

```json
{
  "value": "not_sure",
  "label": "I'm not sure",
  "scores": {
    "tankless_fit": 0,
    "standard_tank_fit": 0
  },
  "next": "followup_question"
}
```

Rules:

- every `next` value must match another question `id`, a result `id`, or `$winning_result`
- every question `id` must be unique
- every result `id` must be unique
- `start` must match the first question's `id`
- keep IDs lowercase and predictable

## Images

Question images are optional. A question image appears near the top of the question, usually under the title/subtitle and above the answer choices.

```json
"image_url": "https://example.com/question-image.jpg"
```

Use question images when the whole question needs visual context.

Answer images are also optional. An answer image appears inside that specific answer choice.

```json
{
  "value": "tankless",
  "label": "Tankless",
  "image_url": "https://example.com/tankless.jpg",
  "next": "zip_screen"
}
```

Use answer images when the choices themselves are visual, like tank vs. tankless, attic vs. garage, or product options.

If a question or answer does not have an `image_url`, the app should not show an image placeholder.

## Tooltips

Tooltips are optional helper text for answer choices. They help explain an answer without making the quiz feel too wordy.

```json
{
  "value": "hybrid",
  "label": "Hybrid water heater",
  "tooltip": "A heat pump water heater that uses electricity more efficiently.",
  "scores": {
    "tankless_fit": 1,
    "standard_tank_fit": 0
  },
  "next": "zip_screen"
}
```

Use tooltips for:

- technical terms
- "I don't know" guidance
- code or permit-related notes
- brief explanations of why an answer matters

Avoid using tooltips for required information. If the user must read it, put it in the main label or subtitle instead.

## Optional Features

### Result Gate

Use a result gate when the quiz should collect basic lead information before revealing the result.

Recommended universal result gate fields:

- `contact_name`
- `contact_email`
- `addr_zip`

Example:

```json
{
  "id": "result_gate",
  "type": "form",
  "title": "Where should we send your result?",
  "subtitle": "Enter your name, email, and ZIP code to see your recommendation.",
  "result_gate": true,
  "fields": [
    { "id": "contact_name", "label": "Name", "input_type": "text", "required": true },
    { "id": "contact_email", "label": "Email", "input_type": "email", "required": true, "type": "email" },
    { "id": "addr_zip", "label": "ZIP code", "input_type": "text", "required": true }
  ],
  "next_label": "See My Result",
  "next": "$winning_result"
}
```

The scoring question before this gate should calculate the winning result but route to the gate:

```json
{
  "id": "final_scoring_question",
  "type": "single_select",
  "result_strategy": "highest_score",
  "next": "result_gate",
  "options": []
}
```

The result gate must use the canonical IDs `contact_name`, `contact_email`, and
`addr_zip`, and all three fields must be required. When the user completes this
gate, the app sends the provider-neutral `quiz_email_captured` lifecycle event.
The same browser-generated `leadId` is reused if the user later completes a
ServiceTitan booking. Result gates do not create ServiceTitan records; only the
completed contact form creates a Booking. Quiz answers and contact information
are never sent to GA4.

### Result Availability

Result availability changes the action after the result, not the result itself.

Answers decide the result. ZIP decides what we can do with that result.

```json
{
  "id": "hydro_jetting_fit",
  "title": "Hydro Jetting Is Right For You",
  "message": "Based on your answers, hydro jetting is probably the right direction.",
  "tie_priority": 20,
  "tie_breaker_reason": "Both could work, but we recommend hydro jetting when symptoms suggest a deeper blockage.",
  "availability": {
    "in_area": {
      "message": "Mother serves your ZIP code and can help with this.",
      "next_label": "Get Help With This",
      "next": "booking_capture"
    },
    "out_of_area": {
      "message": "Mother is not serving your ZIP code yet, so we cannot book this through our team right now.",
      "advice": "Your result is still useful. Ask a local plumber whether they include a camera inspection before hydro jetting.",
      "next": null
    }
  }
}
```

### Service Area

For normal quizzes, do not put ZIP lists inside the quiz config. Turn on:

```json
"serviceAreaFilter": true
```

The app will load the shared `service-area.json` file and check the submitted `addr_zip`.

The shared service-area file controls:

- approved ZIP codes
- approved ZIP prefixes
- out-of-area title
- out-of-area message

Only add a `serviceArea` object inside a quiz config if that quiz needs custom out-of-area copy or special rules.

### Booking Capture

ServiceTitan bookings need a name and either a phone number or email. The app
can submit without an address, but a complete service address makes the booking
more useful.

```json
{
  "id": "booking_capture",
  "type": "form",
  "title": "Get a free second opinion",
  "subtitle": "Tell us how to reach you.",
  "fields": [
    { "id": "contact_name", "label": "Name", "input_type": "text", "required": true },
    { "id": "contact_phone", "label": "Phone", "input_type": "tel", "required": true, "type": "phone", "min_digits": 10 },
    { "id": "contact_email", "label": "Email", "input_type": "email", "required": false, "type": "email" }
  ],
  "next_label": "Call Me About My Quote",
  "submit_label": "Call Me About My Quote",
  "pending_label": "Sending...",
  "submit_on_next": true
}
```

Canonical lead fields:

- `contact_name`
- `contact_phone`
- `contact_email`
- `addr_street`
- `addr_unit`
- `addr_city`
- `addr_state`
- `addr_zip`
- `addr_country`

Address fields can still be added when a quiz needs ZIP screening or a complete service address.

Use `submit_on_next: true` on the final form when you want the button to submit the lead instead of navigating to a separate review step.

For high-intent requests, use progressive capture so the first short form saves
the contact before a second form asks for the service address:

```json
{
  "requireServiceAddress": true,
  "questions": [
    {
      "id": "booking_capture",
      "type": "form",
      "fields": [
        { "id": "contact_name", "label": "Name", "required": true },
        { "id": "contact_phone", "label": "Phone", "type": "phone", "required": true }
      ],
      "lead_checkpoint_on_next": true,
      "lead_checkpoint_stage": "contact_capture",
      "next": "service_address"
    },
    {
      "id": "service_address",
      "type": "form",
      "fields": [
        { "id": "addr_street", "label": "Street address", "required": true },
        { "id": "addr_city", "label": "City", "required": true },
        { "id": "addr_state", "input_type": "hidden", "default": "TX", "required": true },
        { "id": "addr_zip", "label": "ZIP code", "required": true }
      ],
      "submit_on_next": true
    }
  ]
}
```

The checkpoint is non-blocking and can still use the configured operational lead
webhook. The final form creates the ServiceTitan booking. Both payloads share the
same `leadId`. Email lifecycle handling is separate from the webhook and remains
disabled until an email provider is configured. When `requireServiceAddress` is
`true`, Vercel rejects final submissions that do not include street, city, state,
and ZIP.

### Pricing

Pricing is only used when:

```json
"pricing": true
```

Pricing configs can include base prices and answer-level adjustments. Basic quizzes should leave pricing off.

When pricing is enabled, pricing data is included in the customer-facing estimate and in the ServiceTitan lead summary.

The pricing model is intentionally generic. The app does not need to know what service is being estimated.

Use `exact` as the real estimate value:

```json
{
  "value": "attic",
  "label": "Attic",
  "pricing": {
    "exact": 650
  }
}
```

The visible low/high range is mostly a customer-facing display range. It keeps the customer engaged before the app has enough information to show a final exact number.

The app can generate that range from the exact total:

```json
"pricing": {
  "range": {
    "low_multiplier": 0.9,
    "high_multiplier": 1.08,
    "round_to": 50,
    "force_generated": true
  }
}
```

Meaning:

- `low_multiplier`: creates the low side of the displayed range from the exact total.
- `high_multiplier`: creates the high side of the displayed range from the exact total.
- `round_to`: rounds displayed prices to a clean increment.
- `force_generated`: ignores explicit `low` and `high` values and generates the display range from `exact`.

Existing configs may still include explicit `low` and `high`:

```json
"pricing": {
  "low": 450,
  "high": 650,
  "exact": 650
}
```

That still works. For new configs, prefer starting with `exact` plus a top-level generated range unless a specific answer truly needs a custom displayed range.

Answer choices can also multiply pricing by a slider or numeric answer. Use this when one slider controls quantity and a later answer controls the method.

```json
{
  "value": "pipe_bursting",
  "label": "Pipe bursting",
  "pricing": {
    "quantity_answer_id": "feet_replaced",
    "low_per_unit": 165,
    "high_per_unit": 245,
    "exact_per_unit": 205
  }
}
```

If `feet_replaced` is `50`, the explicit displayed range contribution is:

```txt
50 * 165 = 8250
50 * 245 = 12250
```

The exact estimate contribution is:

```txt
50 * 205 = 10250
```

You can also add base amounts:

```json
"pricing": {
  "quantity_answer_id": "feet_replaced",
  "base_exact": 5000,
  "exact_per_unit": 125
}
```

If a slider should show a provisional range before the user reaches a priced
answer, add a top-level preview formula. The app stops using it as soon as an
actual priced answer is selected:

```json
"pricing": {
  "preview": {
    "quantity_answer_id": "feet_replaced",
    "low_per_unit": 135,
    "high_per_unit": 245,
    "exact_per_unit": 190
  }
}
```

### Result-Driven Pricing

Use result-driven pricing when the app should recommend the likely project or
service instead of asking the customer to choose it. Each result points to a
generic pricing model:

```json
"pricing": {
  "models": {
    "spot_repair": {
      "quantity_answer_id": "affected_length",
      "base_exact": 6000,
      "exact_per_unit": 130
    },
    "partial_repipe": {
      "quantity_answer_id": "affected_length",
      "base_exact": 8500,
      "exact_per_unit": 155
    }
  }
},
"results": [
  {
    "id": "spot_repair",
    "pricing_model": "spot_repair"
  },
  {
    "id": "partial_repipe",
    "pricing_model": "partial_repipe"
  }
]
```

The highest-scoring result supplies the base pricing formula. Answer-level
`pricing.exact` values still work as modifiers for access, permits, code work,
or other conditions. If the quantity slider has not been reached yet, its
configured default is used for the working estimate.

To show transparent scope ranges before the quiz has enough information to
choose a result, add starting ranges:

```json
"pricing": {
  "starting_ranges_label": "Typical Project Ranges",
  "starting_ranges": [
    { "label": "Targeted repair", "low": 7400, "high": 12000 },
    { "label": "Partial replacement", "low": 12000, "high": 24000 },
    { "label": "Full replacement", "low": 22000, "high": 48600 }
  ]
}
```

Starting ranges disappear as soon as scored answers identify a likely result.
They are replaced by the live estimate from that result's pricing model.

For a more deliberate transition, require a number of submitted diagnostic
answers before the app replaces the starting ranges:

```json
"pricing": {
  "personalize_after_submitted_answers": 2,
  "update_on_answer_submit_only": true
}
```

`personalize_after_submitted_answers` counts submitted single-select,
multi-select, and slider questions. `update_on_answer_submit_only` keeps
single- and multi-select choices from changing the range before the customer
presses Next. Sliders still update live as they move.

### Answer-Level Price Impacts

An estimator can show price modifiers directly on answer choices:

```json
"pricing": {
  "show_option_price_impacts": true
}
```

When enabled, an option with `"pricing": { "exact": 5000 }` displays
`Adds about $5,000`. This setting is off by default. A question can override
the global setting with `"show_price_impacts": false`, and an option can use
`price_impact_label` when the automatic label is not appropriate.

### Quote Comparison

An estimator can compare its range with a price the customer already received.
The quote never changes the app's estimate:

```json
"pricing": {
  "quote_answer_id": "quoted_price"
}
```

Collect that value with a number field. On the result screen the app classifies
the quote as below, within, or above the expected range and explains what the
customer should verify. Leave `quote_answer_id` out when quote comparison is not
part of the estimator.

### Structured Quote Review

Use an opt-in quote review when the customer already has a contractor quote and
the result should compare the price, show plain-language red and green flags,
and provide questions to ask. Set `pricing.show_live_preview` to `false`, add a
top-level `quoteReview` object, and use a result with:

```json
{
  "id": "quote_review_result",
  "result_type": "quote_review",
  "title": "Your Quote Review"
}
```

`quoteReview.answer_ids` identifies the scope, footage, quote, camera evidence,
finding, and location answers. `scope_models` and `location_adjustments` create
the broad comparison range. Selected options provide literal result chips with
`flags`, plus optional `review_questions` and `review_phrase` copy:

```json
{
  "value": "no_camera",
  "label": "No camera inspection",
  "flags": [
    { "tone": "red", "label": "No camera inspection was performed" }
  ]
}
```

For quote reviews where methods use different quantities, route each scope
option to its own slider and set `quoteReview.measurement_by_scope` with an
`answer_id`, display `unit`, `fact_label`, `phrase`, and `range_label`. Use
`low_per_unit` and `high_per_unit` in that scope's model. The existing
`low_per_foot`/`high_per_foot` fields remain supported for sewer quizzes. Set
`require_measurement_for_comparison: true` and add unclear methods to
`no_comparison_scopes` to avoid a false price judgment when scope is unknown.
See `slab-leak-quote-review-config.json` for a complete example.

Each selected answer can contribute zero or more `red` or `green` flags. The
app only gathers and deduplicates them; it does not infer whether a flag is good
or bad from another status or category. This keeps the customer-facing judgment
explicit and controlled by the quiz config.

Use `quoteReview.flag_rules` when a flag depends on a combination of answers:

```json
{
  "flag_rules": [
    {
      "when": {
        "quoted_scope": "full_replacement",
        "camera_finding": "one_section"
      },
      "tone": "red",
      "label": "Full replacement was recommended for one documented damaged section"
    }
  ]
}
```

Every answer in `when` must match for the chip to appear. Use direct option
flags for facts stated by one answer and conditional rules only when comparing
answers adds meaning. Do not mark ordinary project complexity, such as under-slab
access or a large scope, as a red flag by itself.

Quote-review flag rules can also use the calculated `price_status`. Its values
are `too-low`, `below`, `typical`, `high`, and `unavailable` when a fair
comparison cannot be made:

```json
{
  "when": { "price_status": "high" },
  "tone": "red",
  "label": "Quoted price is above the typical range"
}
```

The quote review is a comparison and education tool, not an online diagnosis or
contractor quote. Existing results are unchanged when `result_type` is not
`quote_review`.

### Permit Lookup

Permit lookup is only used when:

```json
"permitLookup": true
```

This is for advanced estimator flows that need city/local-code information. Basic quizzes should leave permit lookup off.

### ServiceTitan

When `serviceTitanBooking` is enabled and the ZIP is in the service area, the app sends a normalized lead package to Vercel.

The ServiceTitan summary is plain text and includes sections like:

- Quiz Submitted
- Customer
- Service Address
- Quiz Answers
- Pricing, when enabled
- Permit, when enabled
- Recommendation / Result
- Page / Tracking

The quiz answers section uses human-readable question and answer labels, not just raw IDs.

Do not put ServiceTitan secrets, API keys, client IDs, or client secrets in a quiz config.

## JSON Reference

Each quiz is controlled by one JSON config file. The same `app.js` can run many different quizzes by loading a different config.

A typical config starts like this:

```json
{
  "meta": {
    "estimatorId": "sample-basic-quiz",
    "serviceName": "Sample basic quiz",
    "version": "basic-quiz-v1"
  },
  "estimatorId": "sample-basic-quiz",
  "quizName": "Should I Buy a Tankless?",
  "serviceName": "Sample basic quiz",
  "features": {
    "pricing": false,
    "permitLookup": false,
    "serviceAreaFilter": true,
    "serviceTitanBooking": true,
    "recommendations": false
  },
  "start": "first_question_id",
  "questions": [],
  "results": []
}
```

Important fields:

- `estimatorId`: stable internal ID for this quiz. Use lowercase words with hyphens.
- `quizName`: customer-facing quiz name.
- `serviceName`: what this lead is about.
- `features`: turns app modules on or off.
- `start`: the ID of the first question.
- `questions`: the list of question steps.
- `results`: possible quiz outcomes.

## Feature Flags

Use feature flags instead of thinking about "quiz mode" or "estimator mode."

```json
"features": {
  "pricing": false,
  "permitLookup": false,
  "serviceAreaFilter": true,
  "serviceTitanBooking": true,
  "recommendations": false
}
```

Feature meanings:

- `pricing`: shows price preview and includes pricing in the lead summary.
- `permitLookup`: runs the permit/local rules lookup.
- `serviceAreaFilter`: checks the ZIP code against the shared service-area list.
- `serviceTitanBooking`: allows the final lead to be sent to ServiceTitan.
- `recommendations`: reserved for future CMS/product recommendations.

## Question Presentation Layer (`layout`, `badge`, `image_alt`)

Keep using the five core question types (`single_select`, `multi_select`, `slider`, `question_group`, `form`). Control how choice options look with an explicit `layout` string instead of creating new question types or per-quiz CSS hacks.

Allowed choice `layout` values (on standalone `single_select` / `multi_select` questions and on individual `items[]` inside a `question_group`):

- `stacked`: Full-width vertical rows. Use for symptom questions and for **labeled diagram + close-up** questions (pair a numbered `question.image_url` overview diagram with option `badge` values like `"1"`, `"2"`, `"3"` and zoomed right-aligned option `image_url` thumbnails). Never auto-promoted to a 2-column grid.
- `image_grid`: Side-by-side visual cards with `object-fit: contain` image/SVG above a short label. Use when the visual *is* the choice (e.g., Gas tank vs. Electric tank vs. Tankless). Any option without `image_url` (such as `"I'm not sure"`) automatically renders as a full-width text option row below the cards.
- `segmented`: Compact horizontal pill buttons for short choices (`Yes` / `No` / `Not sure`, or age ranges).
- `select`: Compact dropdown (`single_select` only).

Rules:

- When `layout` is omitted on an existing config, legacy rendering is preserved (no migration required).
- On `question_group`, container `layout` remains `"rows"` or `"grid"`; put `"stacked"`, `"image_grid"`, `"segmented"`, or `"select"` on individual `items[]` (or `control` as a group default). Grouped items still never branch individually.
- Always provide `image_alt` on visual options (falls back to `option.label`) and on `question.image_url` overview diagrams.
- Validate configs with `npm.cmd run test:configs` (checks allowed `layout` values, reachability, and missing targets).

## Current vs. Planned Support

The current app already supports:

- `single_select` questions
- `multi_select` questions
- `slider` questions
- `question_group` questions
- `form` questions
- ZIP/service-area screening
- optional pricing
- optional permit lookup
- ServiceTitan lead submission
- progressive contact checkpoints before final submission
- configurable submission confirmation screens
- question and answer images
- answer tooltips
- generic result screens
- weighted result scoring
- tie-breaker results

The following ideas are useful for quiz planning, but should be treated as planned structure until the app is updated to support them directly:

- CMS-backed product recommendations

If a quiz needs one of the planned items, write it clearly in the outline anyway. That makes it easier to implement the missing app support cleanly.

## Common Mistakes

Avoid these:

- starting with questions before defining results
- leaving core answer choices unscored
- using missing scores when the answer should be explicitly neutral with `0`
- putting API secrets in a config file
- using duplicate question IDs
- using duplicate result IDs
- setting `start` to an ID that does not exist
- sending an answer `next` to an ID that does not exist
- forgetting required lead fields on a ServiceTitan quiz
- using invalid JSON, such as comments, trailing commas, or single quotes
- making a basic quiz with pricing or permit lookup turned on by accident

## Before You Hand This To ChatGPT

Check:

- results are written first
- every result has an `id`, `title`, and `message`
- every result has `tie_priority` and `tie_breaker_reason`
- every core answer has `scores`
- neutral core answers use explicit `0`
- every branch has a clear `next`
- helper fields are not scored
- ZIP screening is included if the quiz needs service-area filtering
- lead capture is included if the quiz needs ServiceTitan
- pricing and permit lookup are only enabled when truly needed
- cover/result images have been generated and optimized when the quiz needs visuals

## Prompt For ChatGPT

Use this when asking ChatGPT to convert a written quiz into JSON:

```txt
Convert this quiz outline into a JSON config for the estimator/quiz app.

Follow QUIZ_CONFIG_GUIDE.md.
Quizzes show results, and results are scored from the user's answers.
Define the results first, then questions, then answer scores.
Use feature flags, not quiz/estimator mode.
Use lowercase snake_case for question IDs, answer values, and result IDs.
Score every core answer choice.
Use explicit 0 scores for neutral core answers.
Give every result a tie_priority and tie_breaker_reason.
Use canonical lead field IDs for contact and address fields.
Collect addr_zip before lead capture if serviceAreaFilter is enabled.
Use submit_on_next: true on the final lead capture form.
Do not include ServiceTitan secrets or API keys.
Return valid JSON only, with double quotes and no comments.
```
