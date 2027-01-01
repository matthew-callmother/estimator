"use strict";

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const app = require("../app");

const ROOT = path.resolve(__dirname, "..");

function readJson(file) {
  return JSON.parse(fs.readFileSync(path.join(ROOT, file), "utf8"));
}

/* ---------------- Pure Unit Tests ---------------- */

function testPureFunctions() {
  const tankless = readJson("tankless-or-not-quiz-config.json");
  const paired = {
    priority: ["longevity", "savings"], fuel: "gas", current_type: "tank",
    baths: "4_5_plus_b", people: "5_plus"
  };
  const reasons = app.getResultReasons(tankless, "gas_tankless", paired);
  assert.equal(reasons.length, 4);
  assert.equal(new Set(reasons).size, 4);
  assert.match(reasons[0], /Natural gas/);
  assert.match(reasons[1], /several bathrooms/);
  assert.match(reasons[2], /savings that last/);
  assert.deepEqual(reasons, app.getResultReasons(tankless, "gas_tankless", {
    ...paired, priority: ["savings", "longevity"]
  }));
  assert.deepEqual(app.getResultReasons(tankless, "gas_tankless", { contact_name: "Test" }), []);
  // 1. resolveAssetUrl resolves relative paths against config URL, preserves absolute/data URLs
  const prevWindow = global.window;
  global.window = {
    WH_ESTIMATOR_CONFIG_URL: "https://matthew-callmother.github.io/estimator/slab-leak-quote-review-config.json"
  };
  assert.equal(
    app.resolveAssetUrl("./assets/slab-leak-quote-review-cover.webp"),
    "https://matthew-callmother.github.io/estimator/assets/slab-leak-quote-review-cover.webp"
  );
  assert.equal(
    app.resolveAssetUrl("https://cdn.example.com/img.png"),
    "https://cdn.example.com/img.png"
  );
  assert.equal(app.resolveAssetUrl("data:image/png;base64,AAA"), "data:image/png;base64,AAA");
  assert.equal(app.resolveAssetUrl(""), "");
  global.window = prevWindow;

  // 2. Slider normalization & unknown handling
  const sliderQ = {
    id: "quoted_lines",
    type: "slider",
    min: 1,
    max: 10,
    step: 2,
    default: 3,
    unit: "lines",
    allow_unknown: true,
    unknown_value: "unknown",
    pricing: { base_exact: 500, exact_per_unit: 1000 },
    score_ranges: [{ min: 1, max: 10, scores: { res_a: 5 } }]
  };
  assert.equal(app.normalizeSliderValue(sliderQ, 4), 5); // snaps to 1 + round(1.5)*2 = 5
  assert.equal(app.normalizeSliderValue(sliderQ, 99), 10);
  assert.equal(app.normalizeSliderValue(sliderQ, -5), 1);
  assert.equal(app.isSliderUnknownValue(sliderQ, "unknown"), true);
  assert.equal(app.isSliderUnknownValue(sliderQ, 3), false);
  assert.equal(app.formatSliderValue(sliderQ, 5), "5 lines");

  // Unknown slider answers must NOT fall back to defaultValue in scoring or pricing
  assert.equal(app.getSliderPrice(sliderQ, "unknown"), null);
  assert.deepEqual(app.getSliderPrice(sliderQ, 3), {
    exact: 3500,
    low: null,
    high: null,
    quantity: 3,
    hasExplicitRange: false
  });

  const scoredCfg = {
    questions: [sliderQ],
    results: [
      { id: "res_a", title: "Result A", tie_priority: 1, tie_breaker_reason: "A wins ties" },
      { id: "res_b", title: "Result B", tie_priority: 2, tie_breaker_reason: "B wins ties" }
    ]
  };
  assert.deepEqual(app.getResultScores(scoredCfg, { quoted_lines: "unknown" }), {
    res_a: 0,
    res_b: 0
  });
  assert.deepEqual(app.getResultScores(scoredCfg, { quoted_lines: 3 }), {
    res_a: 5,
    res_b: 0
  });

  // Tie breaking prefers higher tie_priority
  const tieOutcome = app.getWinningResultOutcome(scoredCfg, { quoted_lines: "unknown" });
  assert.equal(tieOutcome.isTie, true);
  assert.equal(tieOutcome.winnerId, "res_b");
  assert.equal(tieOutcome.tieBreakerReason, "B wins ties");

  // 3. Pricing calculation + generated ranges + exact mode
  const whCfg = readJson("config.json");
  const whQmap = app.indexQuestions(whCfg);
  const whState = app.defaultState();
  whState.currentId = "results_preview";
  whState.answers = {
    type: "tank",
    tank_fuel: "gas",
    location: "attic",
    access: "easy",
    urgency: "week",
    addr_street: "123 Main St",
    addr_city: "Frisco",
    addr_state: "TX",
    addr_zip: "75034",
    permit_fee_usd: 150,
    expansion_tank_required: true
  };
  const addrSig = "123 main st|frisco|tx|75034";
  whState.meta.permit_done = true;
  whState.meta.permit_sig = addrSig;
  whState.meta.address_submitted_sig = addrSig;

  const pr = app.sumPricing(whCfg, whQmap, whState);
  // Tank (4200) + attic (650) + permit (150) + expansion tank (350) = 5350
  assert.equal(pr.exact, 5350);
  assert.equal(pr.range.source, "generated"); // force_generated: true in config.json
  const display = app.getPriceDisplayState(whCfg, whState, pr);
  assert.equal(display.mode, "exact");
  assert.equal(display.value, "$5,350");

  // Slider unknown in calculatePrice adds 0
  const sliderCfg = {
    questions: [sliderQ],
    pricing: { range: { low_multiplier: 0.9, high_multiplier: 1.1, round_to: 50 } }
  };
  const sliderState = app.defaultState();
  sliderState.answers = { quoted_lines: "unknown" };
  assert.equal(app.calculatePrice(sliderCfg, app.indexQuestions(sliderCfg), sliderState).exact, 0);

  // 4. Field validation & question completion
  assert.equal(app.validateField({ required: true }, "").ok, false);
  assert.equal(app.validateField({ type: "phone", min_digits: 10 }, "(214) 555-1212").ok, true);
  assert.equal(app.validateField({ type: "phone", min_digits: 10 }, "12345").ok, false);
  assert.equal(app.validateField({ type: "email" }, "user@example.com").ok, true);
  assert.equal(app.validateField({ type: "email" }, "not-an-email").ok, false);
  assert.equal(app.validateField({ type: "number", min: 500, max: 1000 }, "400").ok, false);
  assert.equal(app.validateField({ type: "number", min: 500, max: 1000 }, "750").ok, true);
  assert.equal(app.isQuestionComplete({ id: "ms", type: "multi_select", min_selected: 2 }, { ms: ["a"] }), false);
  assert.equal(app.isQuestionComplete({ id: "ms", type: "multi_select", min_selected: 2 }, { ms: ["a", "b"] }), true);

  // 5. Service area checks
  const areaCfg = {
    features: { serviceAreaFilter: true },
    serviceArea: { allowedZips: ["75034"], allowedZipPrefixes: ["752"] }
  };
  assert.equal(app.getServiceAreaStatus(areaCfg, { addr_zip: "75034-1234" }, { serviceAreaFilter: true }).eligible, true);
  assert.equal(app.getServiceAreaStatus(areaCfg, { addr_zip: "75201" }, { serviceAreaFilter: true }).eligible, true);
  assert.equal(app.getServiceAreaStatus(areaCfg, { addr_zip: "90210" }, { serviceAreaFilter: true }).eligible, false);

  // 6. Attribution classification & analytics PII stripping
  assert.equal(app.classifyAttribution({ utms: {}, clickIds: { gclid: "abc" }, referrerHost: "" }), "paid_search");
  assert.equal(app.classifyAttribution({ utms: {}, clickIds: { fbclid: "xyz" }, referrerHost: "" }), "paid_social");
  assert.equal(app.classifyAttribution({ utms: {}, clickIds: {}, referrerHost: "google.com" }), "organic_search");
  assert.equal(app.classifyAttribution({ utms: {}, clickIds: {}, referrerHost: "facebook.com" }), "organic_social");
  assert.equal(app.classifyAttribution({ utms: {}, clickIds: {}, referrerHost: "yelp.com" }), "referral");
  assert.equal(app.classifyAttribution({ utms: {}, clickIds: {}, referrerHost: "" }), "direct");

  const sanitized = app.sanitizeAnalyticsDetails({
    estimatorId: "slab",
    step_id: "q1",
    name: "Jane",
    email: "jane@example.com",
    phone: "5551234567",
    zip: "75034",
    leadId: "est-lead-1",
    answers: { q1: "a" }
  });
  assert.deepEqual(sanitized, { estimatorId: "slab", step_id: "q1" });

  // 7. Presentation layer helpers & mid-flow result progress
  assert.equal(app.resolveChoiceLayout({ layout: "image_grid" }), "image_grid");
  assert.equal(app.resolveChoiceLayout({ layout: "stacked" }), "stacked");
  assert.equal(app.resolveChoiceLayout({ layout: "unknown_mode" }), null);
  assert.equal(app.resolveChoiceLayout({ control: "segmented" }, { layout: "image_grid" }), "image_grid");
  assert.equal(app.resolveChoiceLayout({ control: "segmented" }, { id: "age" }), "segmented");
  assert.equal(app.getOptionImageAlt({ label: "Gas tank", image_alt: "Gas tank diagram" }), "Gas tank diagram");
  assert.equal(app.getOptionImageAlt({ label: "Gas tank" }), "Gas tank");
  assert.equal(app.getOptionBadge({ badge: "1" }), "1");

  const midResultCfg = {
    start: "q1",
    questions: [
      { id: "q1", type: "single_select", next: "res_1", options: [{ value: "a", label: "A" }] },
      { id: "zip_check", type: "form", next: "contact", fields: [] },
      { id: "contact", type: "form", fields: [] }
    ],
    results: [{ id: "res_1", title: "Fit", next: "zip_check" }]
  };
  const midProgress = app.calculateProgress(app.indexQuestions(midResultCfg), midResultCfg, {
    currentId: "res_1",
    history: ["q1"],
    answers: {}
  });
  assert.equal(midProgress.total, 3);
  assert.equal(midProgress.percent, 33);
}

/* ---------------- Minimal DOM Harness for Flow Tests ---------------- */

function createDomEnvironment({ configUrl, config, municipalities, serviceArea, bookingsHandler }) {
  const storage = new Map();
  const listeners = new Map();
  const dataLayer = [];
  const dispatchedEvents = [];

  class ClassList {
    constructor(el) { this.el = el; this.set = new Set(); }
    sync() { this.el._className = [...this.set].join(" "); }
    setFromString(str) {
      this.set = new Set(String(str || "").split(/\s+/).filter(Boolean));
      this.sync();
    }
    add(...names) { names.forEach((n) => n && this.set.add(n)); this.sync(); }
    remove(...names) { names.forEach((n) => this.set.delete(n)); this.sync(); }
    toggle(name, force) {
      const next = force === undefined ? !this.set.has(name) : Boolean(force);
      if (next) this.set.add(name); else this.set.delete(name);
      this.sync();
      return next;
    }
    contains(name) { return this.set.has(name); }
  }

  class MockNode {
    constructor(nodeType) { this.nodeType = nodeType; this.parentNode = null; }
  }

  class MockText extends MockNode {
    constructor(text) { super(3); this.nodeValue = String(text); }
    get textContent() { return this.nodeValue; }
    set textContent(v) { this.nodeValue = String(v); }
  }

  class MockElement extends MockNode {
    constructor(tagName) {
      super(1);
      this.tagName = String(tagName).toUpperCase();
      this.children = [];
      this.attributes = new Map();
      this.dataset = {};
      this.style = {};
      this.events = new Map();
      this._className = "";
      this.classList = new ClassList(this);
      this.value = "";
      this.checked = false;
      this.disabled = false;
    }
    get className() { return this._className; }
    set className(v) { this.classList.setFromString(v); }
    get id() { return this.attributes.get("id") || ""; }
    set id(v) { this.setAttribute("id", v); }
    setAttribute(k, v) {
      this.attributes.set(k, String(v));
      if (k === "class") this.className = v;
      if (k === "value") this.value = String(v);
      if (k === "disabled") this.disabled = true;
    }
    getAttribute(k) { return this.attributes.get(k) ?? null; }
    removeAttribute(k) {
      this.attributes.delete(k);
      if (k === "disabled") this.disabled = false;
    }
    appendChild(child) {
      if (child.parentNode) {
        const idx = child.parentNode.children.indexOf(child);
        if (idx >= 0) child.parentNode.children.splice(idx, 1);
      }
      child.parentNode = this;
      this.children.push(child);
      return child;
    }
    replaceChildren(...nodes) {
      this.children = [];
      nodes.forEach((n) => this.appendChild(n));
    }
    get innerHTML() { return this.textContent; }
    set innerHTML(v) {
      this.children = [];
      if (v) this.appendChild(new MockText(v));
    }
    get textContent() {
      return this.children.map((c) => c.textContent).join("");
    }
    set textContent(v) {
      this.children = [];
      if (v !== "" && v !== null && v !== undefined) this.appendChild(new MockText(v));
    }
    addEventListener(type, fn) {
      if (!this.events.has(type)) this.events.set(type, []);
      this.events.get(type).push(fn);
    }
    dispatchEvent(evt) {
      const event = {
        type: evt.type,
        target: evt.target || this,
        defaultPrevented: false,
        preventDefault() { this.defaultPrevented = true; },
        stopPropagation() { this._stopped = true; }
      };
      let curr = this;
      while (curr && !event._stopped) {
        for (const fn of (curr.events?.get(event.type) || [])) fn(event);
        curr = curr.parentNode;
      }
      return !event.defaultPrevented;
    }
    click() {
      if (this.disabled) return;
      this.dispatchEvent({ type: "click", target: this });
    }
    matchesSelector(part) {
      if (!part) return true;
      const attrMatch = part.match(/^([a-z0-9_-]*|\.[a-z0-9_-]+)?\[([^\]=]+)(?:="([^"]*)")?\]$/i);
      if (attrMatch) {
        const [, base, attr, expected] = attrMatch;
        if (base && !this.matchesSelector(base)) return false;
        const actual = this.getAttribute(attr);
        return expected === undefined ? actual !== null : actual === expected;
      }
      if (part.startsWith("#")) return this.id === part.slice(1);
      if (part.startsWith(".")) return this.classList.contains(part.slice(1));
      return this.tagName === part.toUpperCase();
    }
    querySelectorAll(selector) {
      const selectors = selector.split(",").map((s) => s.trim()).filter(Boolean);
      const out = [];
      const walk = (node) => {
        for (const child of node.children) {
          if (child.nodeType === 1) {
            for (const sel of selectors) {
              const parts = sel.split(/\s+/);
              if (parts.length === 1 && child.matchesSelector(parts[0])) {
                out.push(child);
                break;
              }
              if (parts.length === 2 && child.matchesSelector(parts[1])) {
                let anc = child.parentNode;
                let matched = false;
                while (anc && anc.nodeType === 1) {
                  if (anc.matchesSelector(parts[0])) { matched = true; break; }
                  anc = anc.parentNode;
                }
                if (matched) { out.push(child); break; }
              }
            }
            walk(child);
          }
        }
      };
      walk(this);
      return out;
    }
    querySelector(selector) { return this.querySelectorAll(selector)[0] || null; }
  }

  const mount = new MockElement("div");
  mount.id = "wh-estimator";
  const head = new MockElement("head");
  const body = new MockElement("body");
  body.appendChild(mount);

  const doc = {
    readyState: "complete",
    head,
    body,
    createElement: (tag) => new MockElement(tag),
    createTextNode: (text) => new MockText(text),
    getElementById: (id) => (id === "wh-estimator" ? mount : body.querySelector(`#${id}`)),
    querySelector: (sel) => body.querySelector(sel) || head.querySelector(sel),
    contains: (node) => {
      let cur = node;
      while (cur) { if (cur === body || cur === head) return true; cur = cur.parentNode; }
      return false;
    },
    referrer: "",
    addEventListener: (type, fn) => {
      if (!listeners.has(type)) listeners.set(type, []);
      listeners.get(type).push(fn);
    }
  };

  const win = {
    WH_ESTIMATOR_CONFIG_URL: configUrl,
    WH_ESTIMATOR_MUNICIPALITIES_URL: "https://example.test/municipalities.json",
    WH_ESTIMATOR_SERVICE_AREA_URL: "https://example.test/service-area.json",
    WH_ESTIMATOR_BOOKING_ENDPOINT: "https://example.test/api/bookings",
    dataLayer,
    confirm: () => true,
    alert: (msg) => { throw new Error(`Unexpected alert: ${msg}`); },
    dispatchEvent: (evt) => dispatchedEvents.push(evt),
    crypto: global.crypto
  };

  const localStorageMock = {
    getItem: (k) => (storage.has(k) ? storage.get(k) : null),
    setItem: (k, v) => storage.set(k, String(v)),
    removeItem: (k) => storage.delete(k)
  };

  const fetchMock = async (url, options = {}) => {
    const u = String(url);
    if (u.startsWith(configUrl)) return { ok: true, status: 200, json: async () => JSON.parse(JSON.stringify(config)) };
    if (u.includes("municipalities.json")) return { ok: true, status: 200, json: async () => municipalities };
    if (u.includes("service-area.json")) return { ok: true, status: 200, json: async () => serviceArea };
    if (u.includes("/api/bookings")) {
      const bodyPayload = JSON.parse(options.body || "{}");
      const result = bookingsHandler ? await bookingsHandler(bodyPayload) : { ok: true, bookingId: "bk-1" };
      return { ok: true, status: 200, json: async () => result };
    }
    throw new Error(`Unexpected fetch URL in test: ${u}`);
  };

  const prev = {
    document: global.document,
    window: global.window,
    location: global.location,
    localStorage: global.localStorage,
    requestAnimationFrame: global.requestAnimationFrame,
    CustomEvent: global.CustomEvent,
    fetch: global.fetch,
    Node: global.Node
  };

  global.document = doc;
  global.window = win;
  global.location = { href: "https://www.callmother.com/estimator?utm_source=google&gclid=test123" };
  global.localStorage = localStorageMock;
  global.requestAnimationFrame = (cb) => { cb(); return 1; };
  global.CustomEvent = function (type, init = {}) { this.type = type; this.detail = init.detail; };
  global.fetch = fetchMock;
  global.Node = MockNode;

  return {
    mount,
    dataLayer,
    dispatchedEvents,
    storage,
    restore: () => { Object.assign(global, prev); }
  };
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 25));

async function testWaterHeaterFlow() {
  const config = readJson("config.json");
  // Speed up permit lookup delay for tests
  const fastConfig = JSON.parse(JSON.stringify(config));
  fastConfig.questions.find((q) => q.id === "permit_check").duration_ms = 10;
  const municipalities = readJson("municipalities-dfw.json");
  municipalities.cities.Frisco = { permit_fee_usd: 150, expansion_tank_required: true };
  const serviceArea = readJson("service-area.json");
  const bookings = [];

  const env = createDomEnvironment({
    configUrl: "https://example.test/config.json",
    config: fastConfig,
    municipalities,
    serviceArea,
    bookingsHandler: (payload) => { bookings.push(payload); return { ok: true, bookingId: "st-99" }; }
  });

  try {
    await app.boot();
    const pickOption = (label) => {
      const option = env.mount.querySelectorAll(".quiz-option").find((el) => el.textContent.includes(label));
      assert.ok(option, `Missing option containing "${label}"`);
      option.click();
    };
    const clickNext = async () => {
      const next = env.mount.querySelector(".quiz_next-button");
      assert.ok(next && !next.disabled, "Expected Next button to be enabled");
      next.click();
      await flush();
    };

    // Walk through branching water-heater questions
    pickOption("Tank");
    await clickNext();
    pickOption("Gas");
    await clickNext();
    pickOption("Garage");
    await clickNext();
    pickOption("Easy");
    await clickNext();
    pickOption("This week");
    await clickNext();

    // Address gate
    const addrInputs = env.mount.querySelectorAll(".quiz_text-input-field");
    assert.equal(addrInputs.length, 5);
    const setInput = (idx, val) => {
      addrInputs[idx].value = val;
      addrInputs[idx].dispatchEvent({ type: "input", target: addrInputs[idx] });
    };
    setInput(0, "100 Main St");
    setInput(2, "Frisco");
    setInput(3, "TX");
    setInput(4, "75034");
    await clickNext();

    // Wait for loading_lookup timer (10ms + 200ms)
    await new Promise((resolve) => setTimeout(resolve, 260));

    // Contact gate should now show Exact Total ($4,700 = 4200 tank + 150 Frisco permit + 350 expansion tank)
    assert.equal(env.mount.querySelector(".quiz_price-preview-top span").textContent, "Exact Total");
    assert.equal(env.mount.querySelector(".quiz_price-preview-value").textContent, "$4,700");

    const contactInputs = env.mount.querySelectorAll(".quiz_text-input-field");
    contactInputs[0].value = "Alex Homeowner";
    contactInputs[0].dispatchEvent({ type: "input", target: contactInputs[0] });
    contactInputs[1].value = "(214) 555-0199";
    contactInputs[1].dispatchEvent({ type: "input", target: contactInputs[1] });
    contactInputs[2].value = "alex@example.com";
    contactInputs[2].dispatchEvent({ type: "input", target: contactInputs[2] });
    await clickNext();

    // Summary -> Submit
    await clickNext();
    await clickNext();

    assert.equal(bookings.length, 1);
    assert.equal(bookings[0].name, "Alex Homeowner");
    assert.equal(bookings[0].exactTotal, 4700);
    assert.equal(bookings[0].permit.city, "Frisco");
    assert.equal(bookings[0].attribution.current.channel, "paid_search");

    // Verify GA4 dataLayer events contain zero PII
    assert.ok(env.dataLayer.some((evt) => evt.event === "estimator_submit_success"));
    for (const evt of env.dataLayer) {
      assert.equal(evt.name, undefined);
      assert.equal(evt.email, undefined);
      assert.equal(evt.phone, undefined);
    }
  } finally {
    env.restore();
  }
}

async function testSlabLeakQuoteReviewFlow() {
  const config = readJson("slab-leak-quote-review-config.json");
  const env = createDomEnvironment({
    configUrl: "https://matthew-callmother.github.io/estimator/slab-leak-quote-review-config.json",
    config,
    municipalities: { cities: {} },
    serviceArea: { allowedZips: [] }
  });

  try {
    await app.boot();

    // Cover screen should resolve relative ./assets/... image against configUrl
    const coverImg = env.mount.querySelector(".quiz_cover-image");
    assert.equal(
      coverImg.getAttribute("src"),
      "https://matthew-callmother.github.io/estimator/assets/slab-leak-quote-review-cover.webp"
    );
    env.mount.querySelector(".quiz_cover-button").click();
    await flush();

    // Step 1: quoted_scope -> repipe
    env.mount.querySelectorAll(".quiz-option").find((el) => el.textContent.includes("Replace water lines")).click();
    env.mount.querySelector(".quiz_next-button").click();
    await flush();

    // Step 2: slider with allow_unknown -> check unknown box
    const unknownCheckbox = env.mount.querySelector(".quiz_slider-unknown input");
    unknownCheckbox.checked = true;
    unknownCheckbox.dispatchEvent({ type: "change", target: unknownCheckbox });
    env.mount.querySelector(".quiz_next-button").click();
    await flush();

    // Step 3: quote_amount
    const quoteInput = env.mount.querySelector(".quiz_text-input-field");
    quoteInput.value = "9500";
    quoteInput.dispatchEvent({ type: "input", target: quoteInput });
    env.mount.querySelector(".quiz_next-button").click();
    await flush();

    // Step 4: leak_detection -> no_test (skips leak_finding straight to project_details)
    env.mount.querySelectorAll(".quiz-option").find((el) => el.textContent.includes("without leak testing")).click();
    env.mount.querySelector(".quiz_next-button").click();
    await flush();

    // Step 5: question_group project_details (uses <select>)
    const selects = env.mount.querySelectorAll(".quiz_group-select");
    assert.equal(selects.length, 3);
    ["under_finished_room", "one", "slab"].forEach((val, idx) => {
      selects[idx].value = val;
      selects[idx].dispatchEvent({ type: "change", target: selects[idx] });
    });
    env.mount.querySelector(".quiz_next-button").click();
    await flush();

    // Step 6: question_group proposal_details (uses .quiz_group-option buttons)
    const groups = env.mount.querySelectorAll(".quiz_group-options");
    assert.equal(groups.length, 4);
    groups.forEach((group) => {
      group.querySelectorAll(".quiz_group-option")[0].click();
    });
    env.mount.querySelector(".quiz_next-button").click();
    await flush();

    // Result screen: quote review
    assert.equal(env.mount.querySelector(".quiz_quote-review-quote-value").textContent, "$9,500*");
    assert.equal(env.mount.querySelector(".quiz_quote-review-price-assessment").textContent, "Needs a closer review");
    const ctaImg = env.mount.querySelector(".quiz_quote-review-cta-image img");
    assert.equal(
      ctaImg.getAttribute("src"),
      "https://matthew-callmother.github.io/estimator/assets/slab-leak-quote-review-result.webp"
    );
    const qHeading = env.mount.querySelector(".quiz_quote-review-questions .quiz_quote-review-section-title").textContent;
    assert.match(qHeading, /^Ask (this question|these \d+ questions)$/);
  } finally {
    env.restore();
  }
}

async function testPresentationLayoutsFlow() {
  const cfg = {
    estimatorId: "layout-test",
    start: "mixed_start",
    questions: [
      {
        id: "mixed_start",
        type: "question_group",
        layout: "rows",
        title: "Tell us about your water heater",
        items: [
          {
            id: "heater_type",
            type: "single_select",
            label: "What kind of water heater do you have?",
            layout: "image_grid",
            options: [
              { value: "gas_tank", label: "Gas tank", image_url: "./assets/gas.svg", image_alt: "Gas tank diagram" },
              { value: "electric_tank", label: "Electric tank", image_url: "./assets/electric.svg" },
              { value: "not_sure", label: "I'm not sure" }
            ]
          },
          {
            id: "heater_age",
            type: "single_select",
            label: "About how old is it?",
            layout: "segmented",
            options: [
              { value: "under_5", label: "Under 5 yrs" },
              { value: "5_to_10", label: "5-10 yrs" },
              { value: "over_10", label: "10+ yrs" }
            ]
          }
        ],
        next: "leak_spot"
      },
      {
        id: "leak_spot",
        type: "single_select",
        layout: "stacked",
        title: "Where is the leak coming from?",
        image_url: "./assets/overview.svg",
        image_alt: "Numbered water heater overview diagram",
        options: [
          {
            value: "supply_lines",
            badge: "1",
            label: "Top supply lines",
            description: "Water dripping where pipes enter the top",
            image_url: "./assets/closeup-1.svg",
            image_alt: "Close-up of top supply lines"
          },
          {
            value: "tp_valve",
            badge: "2",
            label: "T&P relief valve",
            description: "Discharge pipe on the side",
            image_url: "./assets/closeup-2.svg"
          }
        ],
        next: "standalone_segmented"
      },
      {
        id: "standalone_segmented",
        type: "single_select",
        layout: "segmented",
        title: "Is the pilot light currently lit?",
        options: [
          { value: "yes", label: "Yes" },
          { value: "no", label: "No" },
          { value: "not_sure", label: "Not sure" }
        ],
        next: "standalone_select"
      },
      {
        id: "standalone_select",
        type: "single_select",
        layout: "select",
        title: "Which brand is on the label?",
        options: [
          { value: "rheem", label: "Rheem" },
          { value: "ao_smith", label: "A.O. Smith" }
        ],
        next: "legacy_inferred"
      },
      {
        id: "legacy_inferred",
        type: "single_select",
        title: "Legacy question without layout field",
        options: [
          { value: "tank", label: "Tank", image_url: "./assets/tank.png" },
          { value: "tankless", label: "Tankless", image_url: "./assets/tankless.png" }
        ]
      }
    ]
  };

  const env = createDomEnvironment({
    configUrl: "https://example.test/layout-test-config.json",
    config: cfg,
    municipalities: { cities: {} },
    serviceArea: { allowedZips: [] }
  });

  try {
    await app.boot();

    // Mixed question_group: image_grid + segmented
    const fullItem = env.mount.querySelector(".quiz_group-item--full");
    assert.ok(fullItem, "Expected image_grid item in group to span full width");
    const gridWrap = env.mount.querySelector(".quiz_layout--image-grid");
    assert.ok(gridWrap, "Expected quiz_layout--image-grid wrapper");
    assert.equal(gridWrap.classList.contains("has-images"), false);
    const fallbackOpt = gridWrap.querySelector(".quiz-option--text-fallback");
    assert.ok(fallbackOpt && fallbackOpt.textContent.includes("I'm not sure"));
    const imgs = gridWrap.querySelectorAll(".quiz_option-img");
    assert.equal(imgs[0].getAttribute("alt"), "Gas tank diagram");
    assert.equal(imgs[1].getAttribute("alt"), "Electric tank"); // fallback to label

    // Select both items and advance
    gridWrap.querySelectorAll(".quiz-option")[0].click();
    env.mount.querySelector(".is-segmented .quiz_group-option").click();
    env.mount.querySelector(".quiz_next-button").click();
    await flush();

    // Stacked with numbered badges + right-aligned close-up images
    const stackedWrap = env.mount.querySelector(".quiz_layout--stacked");
    assert.ok(stackedWrap, "Expected quiz_layout--stacked wrapper");
    assert.equal(stackedWrap.classList.contains("has-images"), false);
    const heroImg = env.mount.querySelector(".quiz_question-image");
    assert.equal(heroImg.getAttribute("alt"), "Numbered water heater overview diagram");
    const badges = stackedWrap.querySelectorAll(".quiz_option-badge");
    assert.equal(badges.length, 2);
    assert.equal(badges[0].textContent, "1");
    assert.equal(badges[1].textContent, "2");
    stackedWrap.querySelectorAll(".quiz-option")[0].click();
    env.mount.querySelector(".quiz_next-button").click();
    await flush();

    // Standalone segmented
    const segWrap = env.mount.querySelector(".quiz_layout--segmented");
    assert.ok(segWrap, "Expected quiz_layout--segmented wrapper");
    segWrap.querySelectorAll(".quiz-option")[0].click();
    env.mount.querySelector(".quiz_next-button").click();
    await flush();

    // Standalone select
    const selectEl = env.mount.querySelector(".quiz_group-select");
    assert.ok(selectEl, "Expected standalone select dropdown");
    selectEl.value = "rheem";
    selectEl.dispatchEvent({ type: "change", target: selectEl });
    env.mount.querySelector(".quiz_next-button").click();
    await flush();

    // Legacy question without layout preserves .has-images
    const legacyWrap = env.mount.querySelector(".quiz-options-wrapper");
    assert.equal(legacyWrap.classList.contains("has-images"), true);
  } finally {
    env.restore();
  }
}

async function testConditionalOptionsFlow() {
  assert.equal(app.isOptionVisible({ value: "pilot", hide_if: { heater_type: "electric_tank" } }, { heater_type: "electric_tank" }), false);
  assert.equal(app.isOptionVisible({ value: "pilot", hide_if: { heater_type: "electric_tank" } }, { heater_type: "gas_tank" }), true);
  assert.equal(app.isOptionVisible({ value: "pilot", hide_if: { heater_type: "electric_tank" } }, { heater_type: "not_sure" }), true);
  assert.equal(app.isOptionVisible({ value: "gas_only", show_if: { heater_type: ["gas_tank", "not_sure"] } }, { heater_type: "electric_tank" }), false);
  assert.equal(app.isOptionVisible({ value: "gas_only", show_if: { heater_type: ["gas_tank", "not_sure"] } }, { heater_type: "gas_tank" }), true);

  const condConfig = {
    meta: { title: "Conditional Options Test", configId: "cond-options-test" },
    start: "heater_type",
    results: [
      { id: "gas_issue", title: "Gas issue", tie_priority: 10 },
      { id: "electric_issue", title: "Electric issue", tie_priority: 10 }
    ],
    questions: [
      {
        id: "heater_type",
        type: "single_select",
        title: "Heater type?",
        options: [
          { value: "gas_tank", label: "Gas tank" },
          { value: "electric_tank", label: "Electric tank" }
        ],
        next: "symptom"
      },
      {
        id: "symptom",
        type: "single_select",
        title: "Symptom?",
        options: [
          { value: "pilot_out", label: "Pilot will not light", hide_if: { heater_type: "electric_tank" }, scores: { gas_issue: 5, electric_issue: 0 } },
          { value: "breaker_trips", label: "Breaker trips", hide_if: { heater_type: "gas_tank" }, scores: { gas_issue: 0, electric_issue: 5 } },
          { value: "no_hot_water", label: "No hot water", scores: { gas_issue: 1, electric_issue: 1 } }
        ],
        next: "$winning_result"
      }
    ]
  };

  // Hidden option should never contribute to scores even if stale in answers
  const scores = app.getResultScores(condConfig, { heater_type: "electric_tank", symptom: "pilot_out" });
  assert.equal(scores.gas_issue, 0);

  const env = createDomEnvironment({
    configUrl: "https://example.test/cond-options-config.json",
    config: condConfig,
    municipalities: { cities: {} },
    serviceArea: { allowedZips: [] }
  });
  try {
    await app.boot();

    // Pick Electric tank -> Pilot option should be excluded
    env.mount.querySelectorAll(".quiz-option")[1].click();
    env.mount.querySelector(".quiz_next-button").click();
    await flush();

    const labels = env.mount.querySelectorAll(".quiz_option-label").map((el) => el.textContent);
    assert.deepEqual(labels, ["Breaker trips", "No hot water"]);
  } finally {
    env.restore();
  }
}

async function testTanklessCostEstimatorFlow() {
  const config = readJson("tankless-cost-estimator-config.json");
  for (const [fuel, appliances, resultId, range] of [
    ["Natural gas", "None of these", "straight_swap", [7600, 9400]],
    ["Propane", "None of these", "straight_swap", [7900, 9900]],
    ["Not sure", "None of these", "tankless_setup_check", null],
    ["Electric", "My home doesn't have gas", "electric_tankless_assessment", null]
  ]) {
    const requests = [];
    const env = createDomEnvironment({
      configUrl: "https://example.test/tankless-cost-estimator-config.json",
      config,
      municipalities: { cities: {} },
      serviceArea: { allowedZips: ["75034"] },
      bookingsHandler: (payload) => { requests.push(payload); return { ok: true }; }
    });
    try {
      await app.boot();
      const pick = (selector, label) => {
        const option = env.mount.querySelectorAll(selector).find((el) => el.textContent.trim() === label);
        assert.ok(option, `Missing option "${label}"`);
        option.click();
      };
      const next = async () => {
        const button = env.mount.querySelector(".quiz_next-button");
        assert.ok(button && !button.disabled);
        button.click();
        await flush();
      };
      env.mount.querySelector(".quiz_cover-button").click();
      await flush();
      pick(".quiz-option", "Tankless");
      pick(".quiz-option", fuel);
      await next();
      pick(".quiz-option", "Attic");
      await next();
      pick(".quiz-option", appliances);
      await next();
      env.mount.querySelectorAll(".quiz_group-options").forEach((group) => {
        group.querySelectorAll(".quiz_group-option")[0].click();
      });
      await next();
      env.mount.querySelector(".quiz-option").click();
      await next();
      env.mount.querySelectorAll(".quiz_text-input-field").forEach((field, index) => {
        field.value = ["Test Customer", "test@example.com", "75034"][index];
        field.dispatchEvent({ type: "input", target: field });
      });
      await next();
      assert.equal(requests.length, 1, "Only the checkpoint should be submitted");
      const checkpoint = requests[0];
      assert.equal(checkpoint.bookingAction, "record_only");
      assert.equal(checkpoint.selectedResult.id, resultId);
      const displayed = env.mount.querySelector(".quiz_result-price-value");
      if (range) {
        assert.deepEqual([checkpoint.pricing.low, checkpoint.pricing.high], range);
        assert.equal(displayed.textContent, checkpoint.priceRange);
        assert.doesNotMatch(checkpoint.selectedResult.message, /\$\d/);
      } else {
        assert.equal(checkpoint.pricing, undefined);
        assert.equal(displayed, null);
      }
    } finally {
      env.restore();
    }
  }
}

async function testSmartShutoffFlow() {
  const { validateDesign } = require("./quiz-design");
  const config = readJson("smart-water-shutoff-quiz-config.json");
  const both = { motivation: { includes_all: ["leak", "insurance_discount"] } };
  assert.ok(!app.matchesConditionMap(both, { motivation: ["leak"] }));
  assert.ok(app.matchesConditionMap(both, { motivation: ["insurance_discount", "leak"] }));
  assert.ok(!app.matchesConditionMap({ motivation: { excludes: ["leak"] } }, {}));
  assert.ok(!app.matchesConditionMap({ motivation: { excludes: ["leak"] } }, { motivation: ["leak"] }));
  const broken = structuredClone(config);
  const route = broken.questions.find(q => q.routes).routes[0];
  route.when = { motivation: { includes_all: ["typo"] } };
  assert.throws(() => validateDesign(broken), /unknown motivation option/);
  route.when = { motivation: { includes_all: ["leak"], excludes: ["leak"] } };
  assert.throws(() => validateDesign(broken), /conflicting conditions/);
  route.when = { contact_email: "test" };
  assert.throws(() => validateDesign(broken), /expected a preset choice/);
  const active = app.answersOnPath(config, {
    history: ["priority"], currentId: "dealbreaker",
    answers: { motivation: ["insurance_discount"], priority: "easy", dealbreaker: "app" }
  });
  assert.equal(app.getChoiceNext(config.questions.find(q => q.id === "dealbreaker"), active), "trust_app");
  assert.deepEqual(active, { priority: "easy", dealbreaker: "app" });
  const carriers = config.questions.find(q => q.id === "insurance_carrier");
  assert.equal(carriers.options.length, 19);
  for (const result of config.results) {
    for (const option of carriers.options) {
      const answers = { motivation: ["insurance_discount"], insurance_carrier: option.value };
      const matching = config.result_reasons.rules.filter(rule =>
        rule.when.insurance_carrier && (!rule.result || rule.result === result.id) && app.matchesConditionMap(rule.when, answers));
      assert.equal(matching.length, 1);
    }
  }
  const switched = app.answersOnPath(config, {
    history: ["motivation", "priority", "dealbreaker", "home_age", "concern"], currentId: "reassure_cost",
    answers: { motivation: ["travel"], insurance_carrier: "state_farm", concern: "cost" }
  });
  assert.equal(switched.insurance_carrier, undefined);
  const [phyn, moen, watts] = config.results.map(r => r.id);
  for (const [priority, winners] of Object.entries({
    best: [phyn, phyn, phyn], value: [phyn, phyn, phyn],
    easy: [phyn, moen, moen], custom: [phyn, moen, watts], large: [phyn, moen, watts]
  })) {
    ["ratings", "app", "standard"].forEach((dealbreaker, i) => {
      assert.equal(app.getWinningResultOutcome(config, { priority, dealbreaker }).winnerId, winners[i]);
    });
  }
  for (const zip of ["75034", "00000"]) {
    const requests = [];
    const env = createDomEnvironment({
      configUrl: "https://example.test/smart-water-shutoff-quiz-config.json", config,
      serviceArea: { allowedZips: ["75034"] },
      bookingsHandler: body => { requests.push(body); return { ok: true }; }
    });
    try {
      delete window.dataLayer;
      window.location = { pathname: "/quizzes/valve-test/" };
      await Promise.all([app.boot(), app.boot()]);
      const events = name => window.dataLayer.filter(e => e.event === "estimator_" + name);
      assert.equal(events("loaded").length, 1);
      assert.equal(events("loaded")[0].quiz_slug, "valve-test");
      assert.equal(events("loaded")[0].estimator_id, "smart-water-shutoff");
      const next = async () => {
        const button = env.mount.querySelector(".quiz_next-button");
        assert.ok(button && !button.disabled, env.mount.textContent);
        button.click();
        await flush();
      };
      const fill = values => env.mount.querySelectorAll(".quiz_text-input-field").forEach((field, index) => {
        field.value = values[index];
        field.dispatchEvent({ type: "input", target: field });
      });
      env.mount.querySelector(".quiz_cover-button").click();
      await flush();
      assert.equal(events("step_view").at(-1).step_id, "motivation");
      for (const index of [zip === "75034" ? 3 : 4, 1, 2]) {
        env.mount.querySelectorAll(".quiz-option")[index].click();
        await next();
      }
      assert.equal(events("answer")[0].answer_id, zip === "75034" ? "insurance_discount" : "curious");
      const total = events("step_view").at(-1).step_total;
      const routes = zip === "75034" ? [[1, "trust_insurance"]]
        : [[0, "trust_reviews"], [2, "trust_layout"], [1, "trust_app"]];
      for (const [index, screen] of routes) {
        env.mount.querySelectorAll(".quiz-option")[index].click();
        await next();
        const view = events("step_view").at(-1);
        assert.equal(view.step_id, screen);
        assert.equal(view.step_total, total);
        assert.equal(view.step_number, 4);
        assert.equal(env.mount.querySelector(".contentBlock"), null);
        assert.equal(env.mount.querySelector(".quiz_next-button").textContent, "Continue");
        assert.equal(env.mount.querySelectorAll(".quiz-option").length, 0);
        if (index !== 1) {
          env.mount.querySelector(".quiz_back-button").click();
          await flush();
        }
      }
      await next();
      assert.equal(events("step_view").at(-1).step_id, "home_age");
      assert.equal(env.mount.querySelectorAll(".quiz-option").length, 5);
      env.mount.querySelectorAll(".quiz-option")[3].click();
      await next();
      for (const step of ["home_empty", "shutoff_know"]) {
        assert.equal(events("step_view").at(-1).step_id, step);
        env.mount.querySelector(".quiz-option").click();
        await next();
      }
      if (zip === "75034") {
        assert.equal(events("step_view").at(-1).step_id, "insurance_carrier");
        const select = env.mount.querySelector(".quiz_group-select");
        select.value = "chubb";
        select.dispatchEvent({ type: "change", target: select });
      } else {
        assert.equal(events("step_view").at(-1).step_id, "concern");
        env.mount.querySelector(".quiz-option").click();
      }
      await next();
      assert.equal(events("step_view").at(-1).step_id, zip === "75034" ? "reassure_insurance" : "reassure_false_alarm");
      assert.equal(events("step_view").at(-1).step_number, 8);
      assert.equal(env.mount.querySelector(".contentBlock"), null);
      assert.equal(requests.length, 0);
      await next();
      assert.equal(events("step_view").at(-1).step_id, "result_gate");
      fill(["Test Customer", "test@example.com", zip]);
      await next();
      assert.equal(requests.length, 1);
      assert.equal(requests[0].bookingAction, "record_only");
      assert.equal(requests[0].serviceArea.eligible, zip === "75034");
      assert.equal(requests[0].selectedResult.id, moen);
      const reasons = requests[0].selectedResult.reasons;
      assert.equal(reasons.length, 3);
      assert.deepEqual(env.mount.querySelectorAll(".quiz_result-reason").map(li => li.textContent), reasons);
      assert.match(reasons[0], /Flo/);
      assert.match(reasons[2], zip === "75034" ? /guide lists Flo/ : /Curious about water use/);
      assert.equal(events("answer").length, 7 + routes.length);
      assert.match(requests[0].selectedResult.message, /easy app/);
      assert.ok(env.mount.textContent.includes(requests[0].selectedResult.message));
      assert.equal(events("result_view").length, 1);
      assert.equal(events("lead_checkpoint").length, 1);
      if (zip === "00000") {
        assert.doesNotMatch(env.mount.textContent, /Talk to a Plumber/);
        for (let i = 0; i < 9; i++) {
          env.mount.querySelector(".quiz_back-button").click();
          await flush();
        }
        assert.equal(events("step_view").at(-1).step_id, "priority");
        env.mount.querySelector(".quiz-option").click();
        for (let i = 0; i < 9; i++) await next();
        assert.equal(requests.length, 2);
        assert.equal(requests[1].bookingAction, "record_only");
        assert.equal(requests[1].selectedResult.id, phyn);
        assert.doesNotMatch(requests[1].selectedResult.reasons.join(" "), /Flo/);
        assert.match(requests[1].selectedResult.message, /all-around protection/);
        assert.ok(env.mount.textContent.includes(requests[1].selectedResult.message));
      } else {
        await next();
        fill(["2145550101", "100 Main St", "", "Frisco", "TX"]);
        await next();
        assert.equal(requests.length, 2);
        assert.ok(requests[0].leadId);
        assert.equal(requests[1].leadId, requests[0].leadId);
        assert.equal(requests[1].selectedResult.message, requests[0].selectedResult.message);
        assert.deepEqual(requests[1].selectedResult.reasons, reasons);
        assert.equal(requests[1].country, "United States");
        assert.equal(events("submit_success").length, 1);
      }
      const analytics = JSON.stringify(window.dataLayer);
      assert.ok(!reasons.some(reason => analytics.includes(reason)));
      assert.ok(!analytics.includes(requests[0].leadId));
      assert.doesNotMatch(analytics, /Test Customer|test@example.com|2145550101|100 Main St|test123/);
    } finally {
      env.restore();
    }
  }
}

async function testHardWaterQuiz() {
  const config = readJson("hard-water-quiz-config.json");
  for (const [fixtures, bath, leak, source, treatment, winnerId] of [
    [["scale", "noise"], ["skin"], "recent", "city", "neither", "yes_major"],
    [["spots"], ["hair"], "past", "town", "filter", "yes_minor"],
    [["none"], ["none"], "never", "well", "softener", "no"]
  ]) {
    const result = app.getWinningResultOutcome(config, { fixtures, bath, leak, source, treatment });
    assert.equal(result.winnerId, winnerId);
  }
  const env = createDomEnvironment({
    configUrl: "https://example.test/hard-water-quiz-config.json", config,
    serviceArea: { allowedZips: ["75034"] }
  });
  try {
    await app.boot();
    env.mount.querySelector(".quiz_cover-button").click();
    await flush();
    for (const step of ["fixtures", "bath"]) {
      const options = env.mount.querySelectorAll(".quiz-option");
      const active = () => options.filter(o => o.classList.contains("is-input-active"));
      options[0].click();
      options[1].click();
      assert.equal(active().length, 2);
      options.at(-1).click();
      assert.deepEqual(active(), [options.at(-1)]);
      options[0].click();
      assert.deepEqual(active(), [options[0]]);
      env.mount.querySelector(".quiz_next-button").click();
      await flush();
      const answers = env.dataLayer.filter(e => e.event === "estimator_answer" && e.step_id === step);
      assert.deepEqual(answers.map(e => e.answer_id), [step === "fixtures" ? "noise" : "skin"]);
    }
  } finally {
    env.restore();
  }
}

async function run() {
  testPureFunctions();
  await testWaterHeaterFlow();
  await testSlabLeakQuoteReviewFlow();
  await testPresentationLayoutsFlow();
  await testConditionalOptionsFlow();
  await testTanklessCostEstimatorFlow();
  await testSmartShutoffFlow();
  await testHardWaterQuiz();
  console.log("App unit & flow tests passed.");
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
