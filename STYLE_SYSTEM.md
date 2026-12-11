# Estimator / Quiz Style System Guide (for Design Passes)

This file summarizes how [estimator.css](estimator.css) and [app.js](app.js) style quiz steps so you can pair it with screenshots from `layout-showcase.html` and make clean, safe CSS updates without breaking live Webflow embeds.

---

## 1. Architecture & Scoping

- **Single stylesheet:** All quiz styles live in `estimator.css`.
- **Strict root scoping:** Every selector MUST start with `#wh-estimator` so styles never leak into the host Webflow page (`callmother.com`).
- **No per-quiz CSS hacks:** Style layout modes generically (`.quiz_layout--*`) rather than targeting `[data-estimator-id="..."]`.
- **Backwards compatibility:** Existing live quizzes that omit `layout` still rely on legacy `.has-images` / `.quiz-option.has-image` rules (lines ~2321–2411). Leave those intact unless intentionally migrating old quizzes.

---

## 2. Design Tokens (`#wh-estimator`, lines 13–45)

| Token | Value | Usage |
|---|---|---|
| `--quiz-navy` / `--quiz-bg` | `#15154a` | Outer dark frame, primary headings, number badges |
| `--quiz-card` | `#ffffff` | Main quiz card surface |
| `--quiz-text` | `#0a0a3d` | Primary body & option text |
| `--quiz-muted` | `#5f627f` | Subtitles, helper copy, descriptions |
| `--quiz-surface` | `#f6f7fb` | Soft neutral fill (image containers, subtle backgrounds) |
| `--quiz-border` / `--quiz-border-strong` | `#e2e4ee` / `#c7cadb` | Default / hover borders |
| `--quiz-accent` | `#ef2b6b` | Selected border, active radio/badge fill, primary CTA |
| `--quiz-accent-tint` | `#fff4f8` | Selected card background tint |
| `--quiz-focus` / `--quiz-ring` | `rgba(239, 43, 107, 0.22)` / `0.5` | Selected glow & keyboard focus ring |
| `--quiz-radius` / `-md` / `-sm` | `18px` / `13px` / `11px` | Card, option, and thumbnail radii |

---

## 3. Core DOM Structure & State Hooks

### Step Wrapper
```html
<div id="wh-estimator" class="wh-estimator" data-estimator-id="...">
  <div class="quiz_form-component">
    <div class="quiz_main-content">
      <div class="quiz_progress-wrap">...</div>
      <div class="quiz_changable-content quiz-step-single_select">
        <div class="quiz-question-content">
          <div class="quiz_question-title">...</div>
          <div class="quiz_question-subtitle">...</div>
          <div class="quiz_question-image-wrapper">
            <img class="quiz_question-image" ... />
          </div>
        </div>
        <div id="step-content" class="quiz_step-content quiz_step-content--single_select">
          <!-- Options or Question Group rendered here -->
        </div>
        <div class="quiz_nav-actions">...</div>
      </div>
    </div>
  </div>
</div>
```

### Choice Option Markup (`single_select` / `multi_select`)
```html
<div class="quiz-options-wrapper quiz_layout--image-grid"> <!-- or --stacked, --segmented -->
  <div class="quiz-option choice has-image has-badge is-input-active active">
    <label class="wh_choice-radio">
      <input class="wh_choice-native-radio" type="radio" />
      <span class="wh_choice-radio-button" aria-hidden="true"></span>
      <span class="quiz_option-badge" aria-hidden="true">1</span> <!-- optional -->
      <div class="wh_choice-content">
        <div class="quiz_option-label">Label</div>
        <div class="quiz_option-description">Optional helper text (hidden in image_grid)</div>
      </div>
      <div class="quiz_option-img-wrapper">
        <img class="quiz_option-img" ... />
      </div>
    </label>
  </div>
</div>
```

### State Classes (Toggled by `app.js` — Do Not Rename)
- Selected standalone/item card: `.quiz-option.is-input-active.active`
- Selected `question_group` button: `.quiz_group-option.is-selected`
- Text-only fallback option inside `image_grid` (e.g., *"I'm not sure"*): `.quiz-option.quiz-option--text-fallback`
- Full-width item inside `question_group.is-rows`: `.quiz_group-item.quiz_group-item--full`
- Item-level segmented override inside `question_group`: `.quiz_group-item.is-segmented`

---

## 4. Explicit Presentation Modes (Bottom of `estimator.css`, lines ~2413+)

1. **`.quiz_layout--image-grid`** (Side-by-side visual cards)
   - Desktop: `repeat(auto-fit, minmax(150px, 1fr)) !important`
   - Mobile (`<= 600px`): `repeat(2, minmax(0, 1fr)) !important`
   - Image sits on top (`aspect-ratio: 4 / 3`, `object-fit: contain`, `--quiz-surface` background); label sits centered below; radio indicator sits top-right.
   - Any option without `image_url` gets `.quiz-option--text-fallback` (`grid-column: 1 / -1`) so *"I'm not sure"* spans full width below the visual cards.
2. **`.quiz_layout--stacked`** (Full-width rows + optional numbered diagram close-ups)
   - Vertical flex stack (`gap: 10px`), never auto-promoted to a 2-column grid.
   - Row layout: `[radio 20px] [optional .quiz_option-badge 24px] [label + description] [optional right-aligned close-up thumbnail: 112×84px desktop / 84×68px mobile]`.
3. **`.quiz_layout--segmented`** (Compact horizontal pills)
   - Desktop: `repeat(auto-fit, minmax(96px, 1fr)) !important`
   - Hides `.wh_choice-radio-button`, centers text in `min-height: 44px` pills.
4. **`select`** (Dropdown)
   - Uses `.quiz_group-select` (works both standalone and inside `question_group`).

---

## 5. Important CSS Cascade Gotchas in `estimator.css`

- **Line 407 (`grid-template-columns: 1fr !important`):** Base `#wh-estimator .quiz-options-wrapper` sets `1fr !important` to fight Webflow defaults. Any multi-column `.quiz_layout--*` grid MUST use `!important` on `grid-template-columns` and appear after line 2411.
- **Lines 2292–2305:** Webflow width reset forces `width: 100% !important; min-width: 0 !important;` on `.quiz-options-wrapper` and `.quiz-option`.
- **Flexbox radio squishing:** Keep `flex: 0 0 20px; width: 20px; height: 20px;` on `.wh_choice-radio-button` inside flex rows so close-up thumbnails don't compress the circle into an oval.
- **Primary mobile breakpoint:** `@media (max-width: 600px)` (tested at `390×844`).

---

## 6. Known Visual Polish Targets for Design Review

When reviewing screenshots from `layout-showcase.html`, pay special attention to:
1. **Variation 3 (`stacked` + badges + close-ups) on `390px` mobile:** Right-aligned `84×68px` close-up thumbnail + left radio + badge leaves a narrow middle text column (4–5 wrapped lines). Consider tightening mobile padding/font-size or adjusting thumbnail placement on `<= 600px`.
2. **Variation 4 (`mixed question_group`) on `390px` mobile:** 3 image cards in a 2-column grid leave an open right-hand slot on row 2 before `"I'm not sure"`.
3. **Short-step mobile height (Variation 5):** On short screens, ensure the dark `#15154a` background fills `100dvh` cleanly without a white gap at the bottom.
4. **Variation 7 (`stacked` text-only) selected width:** Verify selected option border/shadow/transform doesn't widen the active card past unselected siblings.

---

## 7. Verification After Edits

1. Preview all 7 variations locally in `layout-showcase.html` at desktop (`1280×900`) and mobile (`390×844`).
2. Spot-check `preview.html` (legacy water-heater estimator) to confirm backwards compatibility.
3. Run `npm.cmd test` to ensure all checks and tests still pass.
