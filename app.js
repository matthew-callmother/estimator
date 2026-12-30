(function () {
  "use strict";

  const SCRIPT_DATA = typeof document !== "undefined" ? (document.currentScript?.dataset || {}) : {};
  const DEFAULT_BOOKING_ENDPOINT = "https://estimator-sage-xi.vercel.app/api/bookings";
  const DEFAULT_CONFIG_URL = "https://matthew-callmother.github.io/estimator/config.json";
  const DEFAULT_MUNICIPALITIES_URL = "https://matthew-callmother.github.io/estimator/municipalities-dfw.json";
  const DEFAULT_SERVICE_AREA_URL = "https://matthew-callmother.github.io/estimator/service-area.json";
  const TIPPY_CSS_URL = "https://unpkg.com/tippy.js@6/dist/tippy.css";
  const POPPER_URL = "https://unpkg.com/@popperjs/core@2/dist/umd/popper.min.js";
  const TIPPY_URL = "https://unpkg.com/tippy.js@6/dist/tippy-bundle.umd.min.js";

  const MOUNT_ID = "wh-estimator";
  const STORAGE_KEY = "wh_estimator_routing_state";
  const ATTRIBUTION_STORAGE_KEY = "wh_estimator_attribution";
  const ATTRIBUTION_MAX_AGE_MS = 90 * 24 * 60 * 60 * 1000;
  const STATE_SCHEMA_VERSION = 2;
  const STATE_MAX_AGE_MS = 24 * 60 * 60 * 1000;
  const PROGRESS_COUNTED_TYPES = new Set(["single_select", "multi_select", "slider", "form", "question_group", "summary"]);
  const ALLOWED_CHOICE_LAYOUTS = new Set(["stacked", "segmented", "select", "image_grid"]);
  const ALLOWED_GROUP_LAYOUTS = new Set(["rows", "grid"]);
  const CANONICAL_LEAD_FIELD_IDS = new Set([
    "contact_name",
    "contact_phone",
    "contact_email",
    "addr_street",
    "addr_unit",
    "addr_city",
    "addr_state",
    "addr_zip",
    "addr_country"
  ]);
  const INTERNAL_ANSWER_IDS = new Set([
    "permit_fee_usd",
    "expansion_tank_required",
    "municipality_city",
    "municipality_found"
  ]);
  const UTM_PARAMS = ["utm_source", "utm_medium", "utm_campaign", "utm_content", "utm_term"];
  const CLICK_ID_PARAMS = ["gclid", "gbraid", "wbraid", "msclkid", "fbclid", "ttclid"];
  const ANALYTICS_BLOCKED_KEYS = new Set([
    "name", "email", "phone", "street", "unit", "city", "state", "zip", "country",
    "leadId", "lead_id", "answers", "readableAnswers", "attribution", "pageUrl", "submittedAt"
  ]);

  /* ---------------- Helpers ---------------- */
  const qs = (sel, root = document) => root.querySelector(sel);
  const money = (n) => Math.round(Number(n) || 0).toLocaleString();
  const normalizePhone = (s) => String(s || "").replace(/\D/g, "");
  const isEmpty = (v) => v === null || v === undefined || String(v).trim() === "";
  const safeStr = (v) => String(v == null ? "" : v).trim();

  function sanitizeAnalyticsDetails(details) {
    return Object.entries(details || {}).reduce((clean, [key, value]) => {
      if (ANALYTICS_BLOCKED_KEYS.has(key)) return clean;
      if (["string", "number", "boolean"].includes(typeof value)) clean[key] = value;
      return clean;
    }, {});
  }

  function trackEstimatorEvent(name, details = {}) {
    const cleanDetails = sanitizeAnalyticsDetails(details);
    const event = {
      event: name,
      estimator_id: cleanDetails.estimatorId || "",
      ...cleanDetails
    };
    delete event.estimatorId;

    window.dataLayer ??= [];
    if (Array.isArray(window.dataLayer)) {
      window.dataLayer.push(event);
    }

    window.dispatchEvent(new CustomEvent("wh-estimator-event", { detail: event }));
  }

  function getConfigUrl() {
    const win = typeof window !== "undefined" ? window : {};
    const url = win.WH_ESTIMATOR_CONFIG_URL || SCRIPT_DATA.configUrl || DEFAULT_CONFIG_URL;
    // Legacy Webflow CMS entry supplies the slug instead of the JSON filename.
    return url === "https://matthew-callmother.github.io/estimator/water-heater" ? DEFAULT_CONFIG_URL : url;
  }

  function getMunicipalitiesUrl() {
    const win = typeof window !== "undefined" ? window : {};
    return win.WH_ESTIMATOR_MUNICIPALITIES_URL || SCRIPT_DATA.municipalitiesUrl || DEFAULT_MUNICIPALITIES_URL;
  }

  function getServiceAreaUrl() {
    const win = typeof window !== "undefined" ? window : {};
    return win.WH_ESTIMATOR_SERVICE_AREA_URL || SCRIPT_DATA.serviceAreaUrl || DEFAULT_SERVICE_AREA_URL;
  }

  function getBookingEndpoint() {
    const win = typeof window !== "undefined" ? window : {};
    return win.WH_ESTIMATOR_BOOKING_ENDPOINT || SCRIPT_DATA.bookingEndpoint || DEFAULT_BOOKING_ENDPOINT;
  }

  function resolveAssetUrl(url) {
    const raw = safeStr(url);
    if (!raw) return "";
    if (/^(?:https?:)?\/\/|^data:|^blob:/i.test(raw)) return raw;
    try {
      const baseHref = typeof location !== "undefined" ? location.href : "https://localhost/";
      const baseUrl = new URL(getConfigUrl(), baseHref);
      return new URL(raw, baseUrl).toString();
    } catch {
      return raw;
    }
  }

  function getStorageKey(cfg) {
    const estimatorId = cfg?.estimatorId || cfg?.meta?.estimatorId || "default";
    return `${STORAGE_KEY}:${estimatorId}`;
  }

  function hashString(value) {
    let hash = 0;
    const text = String(value || "");
    for (let i = 0; i < text.length; i += 1) {
      hash = Math.imul(31, hash) + text.charCodeAt(i) | 0;
    }
    return (hash >>> 0).toString(36);
  }

  function createLeadId() {
    const uuid = window.crypto?.randomUUID?.();
    return uuid
      ? `est-lead-${uuid}`
      : `est-lead-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
  }

  function getConfigSignature(cfg) {
    const signatureShape = {
      estimatorId: cfg?.estimatorId || cfg?.meta?.estimatorId || "default",
      version: cfg?.version || cfg?.meta?.version || "",
      start: cfg?.start || "",
      features: cfg?.features || {},
      questions: (cfg?.questions || []).map((q) => ({
        id: q.id,
        type: q.type,
        next: q.next || null,
        routes: q.routes,
        resultGate: q.result_gate || q.resultGate || q.reveals_result || q.revealsResult || false,
        submitOnNext: q.submit_on_next || q.submitOnNext || false,
        options: (q.options || []).map((opt) => ({
          value: opt.value,
          next: opt.next || null
        })),
        fields: (q.fields || []).map((field) => ({
          id: field.id,
          required: Boolean(field.required)
        })),
        items: (q.items || []).map((item) => ({
          id: item.id,
          type: item.type,
          required: item.required !== false,
          options: (item.options || []).map((opt) => ({ value: opt.value }))
        }))
      })),
      results: (cfg?.results || []).map((result) => ({
        id: result.id,
        next: result.next || null,
        availability: result.availability || null
      }))
    };

    return hashString(JSON.stringify(signatureShape));
  }

  // mk() ignores null/undefined/false and flattens arrays
  const mk = (tag, attrs = {}, children = []) => {
    const el = document.createElement(tag);

    for (const [k, v] of Object.entries(attrs || {})) {
      if (k === "class") el.className = v;
      else if (k === "html") el.innerHTML = v;
      else if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2).toLowerCase(), v);
      else if (typeof v === "boolean") {
        if (k in el) el[k] = v;
        if (v) el.setAttribute(k, "");
        else el.removeAttribute(k);
      } else if (v !== null && v !== undefined) el.setAttribute(k, String(v));
    }

    const flat = [];
    const push = (c) => {
      if (c === null || c === undefined || c === false) return;
      if (Array.isArray(c)) c.forEach(push);
      else flat.push(c);
    };
    push(children);

    for (const c of flat) {
      if (c instanceof Node) el.appendChild(c);
      else el.appendChild(document.createTextNode(String(c)));
    }
    return el;
  };

  /* ---------------- Tooltip ---------------- */
  let tippyLoadPromise = null;

  function loadStyleOnce(href) {
    const existing = document.querySelector(`link[data-wh-lib-href="${href}"]`);
    if (existing) return Promise.resolve();

    return new Promise((resolve, reject) => {
      const link = document.createElement("link");
      link.rel = "stylesheet";
      link.href = href;
      link.dataset.whLibHref = href;
      link.onload = resolve;
      link.onerror = () => reject(new Error(`Failed to load stylesheet: ${href}`));
      document.head.appendChild(link);
    });
  }

  function loadScriptOnce(src, globalName) {
    if (globalName && window[globalName]) return Promise.resolve();

    const existing = document.querySelector(`script[data-wh-lib-src="${src}"]`);
    if (existing) {
      if (existing.dataset.loaded === "true") return Promise.resolve();
      return new Promise((resolve, reject) => {
        existing.addEventListener("load", resolve, { once: true });
        existing.addEventListener("error", () => reject(new Error(`Failed to load script: ${src}`)), { once: true });
      });
    }

    return new Promise((resolve, reject) => {
      const script = document.createElement("script");
      script.src = src;
      script.async = true;
      script.dataset.whLibSrc = src;
      script.onload = () => {
        script.dataset.loaded = "true";
        resolve();
      };
      script.onerror = () => reject(new Error(`Failed to load script: ${src}`));
      document.head.appendChild(script);
    });
  }

  function ensureTippy() {
    if (window.tippy) return Promise.resolve(window.tippy);
    if (!tippyLoadPromise) {
      tippyLoadPromise = Promise.all([
        loadStyleOnce(TIPPY_CSS_URL),
        loadScriptOnce(POPPER_URL, "Popper")
      ])
        .then(() => loadScriptOnce(TIPPY_URL, "tippy"))
        .then(() => {
          if (typeof window.tippy !== "function") throw new Error("Tippy did not initialize.");
          return window.tippy;
        });
    }
    return tippyLoadPromise;
  }

  function tooltip(text) {
    if (!text) return null;

    const stopCardClick = (e) => {
      e.preventDefault();
      e.stopPropagation();
    };

    return mk("span", { class: "tipWrap" }, [
      mk("span", {
        class: "tip",
        role: "button",
        tabindex: 0,
        "aria-label": "More information",
        "data-tippy-content": text,
        onClick: stopCardClick
      }, ["?"])
    ]);
  }

  function destroyTooltips(root) {
    root.querySelectorAll(".tip[data-tippy-content]").forEach((tip) => {
      if (tip._tippy) tip._tippy.destroy();
    });
  }

  function initializeTooltips(root) {
    const tips = Array.from(root.querySelectorAll(".tip[data-tippy-content]"));
    if (!tips.length) return;

    ensureTippy()
      .then((tippy) => {
        const liveTips = tips.filter((tip) => document.contains(tip));
        if (!liveTips.length) return;

        tippy(liveTips, {
          allowHTML: true,
          appendTo: () => document.body,
          delay: [60, 60],
          hideOnClick: true,
          interactive: false,
          maxWidth: 280,
          placement: "top",
          theme: "wh-estimator",
          trigger: "mouseenter focus click",
          zIndex: 999999
        });
      })
      .catch((error) => console.error(error));
  }

  function getOptionDescription(opt) {
    return opt?.description || opt?.subtitle || opt?.helper_text || opt?.helperText || "";
  }

  function getOptionTooltip(opt) {
    return opt?.tooltip || opt?.help || "";
  }

  function getOptionImageAlt(opt) {
    return safeStr(opt?.image_alt || opt?.imageAlt || opt?.label || opt?.value || "");
  }

  function getOptionBadge(opt) {
    return safeStr(opt?.badge ?? "");
  }

  function resolveChoiceLayout(q, item = null) {
    const raw = item
      ? (item.layout || item.control || q?.control || "")
      : (q?.layout || q?.control || "");
    const normalized = safeStr(raw).toLowerCase();
    return ALLOWED_CHOICE_LAYOUTS.has(normalized) ? normalized : null;
  }

  function matchesConditionMap(ruleMap, answers) {
    if (!ruleMap || typeof ruleMap !== "object" || Array.isArray(ruleMap)) return false;
    const entries = Object.entries(ruleMap);
    if (!entries.length) return false;

    return entries.every(([questionId, expected]) => {
      const actual = answers?.[questionId];
      if (expected && typeof expected === "object" && !Array.isArray(expected)) {
        if (!Array.isArray(actual) || !actual.length) return false;
        const selected = actual.map(String);
        const tests = Object.entries(expected);
        return tests.length > 0 && tests.every(([operator, values]) => {
          if (!Array.isArray(values) || !values.length) return false;
          const includes = value => selected.includes(String(value));
          if (operator === "includes_all") return values.every(includes);
          if (operator === "excludes") return !values.some(includes);
          return false;
        });
      }
      const expectedList = (Array.isArray(expected) ? expected : [expected]).map((value) => String(value));
      if (Array.isArray(actual)) {
        return actual.some((value) => expectedList.includes(String(value)));
      }
      if (actual === undefined || actual === null || actual === "") return false;
      return expectedList.includes(String(actual));
    });
  }

  function isOptionVisible(opt, answers) {
    if (!opt || typeof opt !== "object") return false;
    const showIf = opt.show_if || opt.showIf;
    const hideIf = opt.hide_if || opt.hideIf;
    if (showIf && typeof showIf === "object" && Object.keys(showIf).length && !matchesConditionMap(showIf, answers)) {
      return false;
    }
    if (hideIf && typeof hideIf === "object" && Object.keys(hideIf).length && matchesConditionMap(hideIf, answers)) {
      return false;
    }
    return true;
  }

  function getVisibleOptions(q, answers) {
    return (q?.options || []).filter((opt) => isOptionVisible(opt, answers));
  }

  /* ---------------- Data Loading ---------------- */
  async function fetchJSON(url) {
    const res = await fetch(url, { cache: "no-store" });
    if (!res.ok) throw new Error(`Failed to load ${url}: ${res.status}`);
    return await res.json();
  }

  function addCacheBuster(url, key = "wh_v") {
    try {
      const parsed = new URL(url, location.href);
      parsed.searchParams.set(key, Date.now().toString(36));
      return parsed.toString();
    } catch {
      const separator = String(url || "").includes("?") ? "&" : "?";
      return `${url}${separator}${key}=${Date.now().toString(36)}`;
    }
  }

  let MUNICACHE = null;
  async function loadMunicipalities() {
    if (MUNICACHE) return MUNICACHE;
    MUNICACHE = await fetchJSON(getMunicipalitiesUrl());
    return MUNICACHE;
  }

  function normalizeCityName(raw, muni) {
    const s = safeStr(raw);
    if (!s) return "";
    const aliased = muni?.aliases?.[s] || s;
    return aliased.replace(/,\s*TX$/i, "").trim();
  }

  function computeAddressSig(cfg, answers) {
    const req = cfg?.pricing?.exact_requires || ["addr_street", "addr_city", "addr_state", "addr_zip"];
    const parts = req.map((k) => safeStr(answers[k]).toLowerCase());
    return parts.join("|");
  }

  /* ---------------- Attribution ---------------- */
  function readAttributionStore() {
    try {
      const raw = localStorage.getItem(ATTRIBUTION_STORAGE_KEY);
      const parsed = raw ? JSON.parse(raw) : null;
      const updatedAt = Number(parsed?.updatedAt || 0);
      if (!parsed || !updatedAt || Date.now() - updatedAt > ATTRIBUTION_MAX_AGE_MS) {
        localStorage.removeItem(ATTRIBUTION_STORAGE_KEY);
        return {};
      }
      return parsed;
    } catch {
      return {};
    }
  }

  function saveAttributionStore(store) {
    try {
      localStorage.setItem(ATTRIBUTION_STORAGE_KEY, JSON.stringify({ ...store, updatedAt: Date.now() }));
    } catch {
      // Attribution is useful but should never block the quiz.
    }
  }

  function getUrlHost(value) {
    try {
      return value ? new URL(value).hostname.replace(/^www\./i, "").toLowerCase() : "";
    } catch {
      return "";
    }
  }

  function getCurrentUrlParams() {
    try {
      return new URL(location.href).searchParams;
    } catch {
      return new URLSearchParams();
    }
  }

  function getParamMap(params, keys) {
    return keys.reduce((out, key) => {
      const value = safeStr(params.get(key));
      if (value) out[key] = value;
      return out;
    }, {});
  }

  function hostMatches(host, patterns) {
    return patterns.some((pattern) => host === pattern || host.endsWith(`.${pattern}`));
  }

  function classifyAttribution({ utms, clickIds, referrerHost }) {
    const source = safeStr(utms.utm_source).toLowerCase();
    const medium = safeStr(utms.utm_medium).toLowerCase().replace(/[-\s]+/g, "_");
    const hasPaidSearchClick = Boolean(clickIds.gclid || clickIds.gbraid || clickIds.wbraid || clickIds.msclkid);
    const hasPaidSocialClick = Boolean(clickIds.fbclid || clickIds.ttclid);
    const paidMediums = new Set(["cpc", "ppc", "paid", "paid_search", "sem"]);
    const socialPaidMediums = new Set(["paid_social", "paidsocial", "social_paid", "paid_social_media"]);
    const searchHosts = ["google.com", "bing.com", "yahoo.com", "duckduckgo.com", "ecosia.org", "ask.com", "aol.com", "baidu.com", "yandex.com"];
    const socialHosts = ["facebook.com", "instagram.com", "tiktok.com", "linkedin.com", "twitter.com", "x.com", "pinterest.com", "reddit.com", "youtube.com"];
    const searchSources = ["google", "bing", "yahoo", "duckduckgo", "ecosia"];
    const socialSources = ["facebook", "instagram", "tiktok", "linkedin", "twitter", "x", "pinterest", "reddit", "youtube"];

    if (hasPaidSearchClick || paidMediums.has(medium) || medium.includes("paid_search")) return "paid_search";
    if (hasPaidSocialClick || socialPaidMediums.has(medium) || (medium.includes("paid") && socialSources.includes(source))) return "paid_social";
    if (medium === "organic" || (!medium && hostMatches(referrerHost, searchHosts)) || (medium === "search" && searchSources.includes(source))) return "organic_search";
    if (medium === "social" || (!medium && hostMatches(referrerHost, socialHosts)) || socialSources.includes(source)) return "organic_social";
    if (safeStr(referrerHost)) return "referral";
    return "direct";
  }

  function buildCurrentAttributionTouch() {
    const params = getCurrentUrlParams();
    const utms = getParamMap(params, UTM_PARAMS);
    const clickIds = getParamMap(params, CLICK_ID_PARAMS);
    const referrer = document.referrer || "";
    const referrerHost = getUrlHost(referrer);
    const currentHost = getUrlHost(location.href);
    const externalReferrer = referrerHost && referrerHost !== currentHost ? referrer : "";
    const externalReferrerHost = externalReferrer ? referrerHost : "";
    const channel = classifyAttribution({ utms, clickIds, referrerHost: externalReferrerHost });

    return {
      channel,
      source: utms.utm_source || externalReferrerHost || (channel === "direct" ? "direct" : ""),
      medium: utms.utm_medium || (channel === "direct" ? "direct" : channel.replace(/^organic_/, "organic_").replace(/^paid_/, "paid_")),
      campaign: utms.utm_campaign || "",
      term: utms.utm_term || "",
      content: utms.utm_content || "",
      utms,
      clickIds,
      referrer: externalReferrer,
      referrerHost: externalReferrerHost,
      pageUrl: location.href,
      landingPageUrl: location.href,
      timestamp: new Date().toISOString()
    };
  }

  function hasMeaningfulAttribution(touch) {
    return Boolean(
      Object.keys(touch.utms || {}).length ||
      Object.keys(touch.clickIds || {}).length ||
      touch.referrerHost
    );
  }

  function getAttribution() {
    const current = buildCurrentAttributionTouch();
    const store = readAttributionStore();
    const meaningful = hasMeaningfulAttribution(current);
    const nextStore = { ...store };

    if (!nextStore.firstTouch) nextStore.firstTouch = current;
    if (!nextStore.lastTouch || meaningful) nextStore.lastTouch = current;
    if (meaningful || !store.firstTouch || !store.lastTouch) saveAttributionStore(nextStore);

    return {
      current,
      firstTouch: nextStore.firstTouch || current,
      lastTouch: nextStore.lastTouch || current
    };
  }

  /* ---------------- State ---------------- */
  function defaultState() {
    return {
      _schemaVersion: STATE_SCHEMA_VERSION,
      _configSignature: null,
      _savedAt: null,
      currentId: null,
      answers: {},
      history: [],
      meta: {
        permit_done: false,
        permit_sig: null,
        address_submitted_sig: null,
        selected_result_id: null,
        selected_result_source: null,
        service_area_status: null,
        service_area_sig: null,
        cover_seen: false,
        lead_checkpoint_sigs: {},
        submission_received_at: null,
        submission_step_id: null
      }
    };
  }

  function hydrateState(parsed) {
    return {
      ...defaultState(),
      ...parsed,
      answers: parsed?.answers && typeof parsed.answers === "object" ? parsed.answers : {},
      history: Array.isArray(parsed?.history) ? parsed.history : [],
      meta: { ...defaultState().meta, ...(parsed?.meta || {}) }
    };
  }

  function readStoredState(key) {
    try {
      const raw = localStorage.getItem(key);
      return raw ? hydrateState(JSON.parse(raw)) : null;
    } catch {
      return null;
    }
  }

  function isStoredStateCompatible(cfg, qmap, state) {
    if (!state) return false;
    if (state._schemaVersion !== STATE_SCHEMA_VERSION) return false;
    if (state._configSignature !== getConfigSignature(cfg)) return false;

    const savedAt = Number(state._savedAt || 0);
    if (!savedAt || Date.now() - savedAt > STATE_MAX_AGE_MS) return false;

    if (state.currentId && !getQuestion(qmap, state.currentId)) return false;
    if ((state.history || []).some((id) => !getQuestion(qmap, id))) return false;

    return true;
  }

  function loadEstimatorState(cfg, qmap) {
    const storageKey = getStorageKey(cfg);
    const state = readStoredState(storageKey);
    if (isStoredStateCompatible(cfg, qmap, state)) return state;

    localStorage.removeItem(storageKey);
    localStorage.removeItem(STORAGE_KEY);
    return defaultState();
  }

  function saveState(state, cfg) {
    state._schemaVersion = STATE_SCHEMA_VERSION;
    state._configSignature = getConfigSignature(cfg);
    state._savedAt = Date.now();
    localStorage.setItem(getStorageKey(cfg), JSON.stringify(state));
  }

  function resetEstimatorState(cfg, state) {
    const fresh = defaultState();
    fresh.currentId = cfg.start || (cfg.questions?.[0]?.id ?? null);

    state.currentId = fresh.currentId;
    state.answers = fresh.answers;
    state.history = fresh.history;
    state.meta = fresh.meta;

    localStorage.removeItem(getStorageKey(cfg));
    localStorage.removeItem(STORAGE_KEY);
  }

  function hasQuizProgress(cfg, state) {
    const startId = cfg.start || (cfg.questions?.[0]?.id ?? null);
    const hasAnswers = Object.values(state.answers || {}).some((value) => {
      if (Array.isArray(value)) return value.length > 0;
      return !isEmpty(value);
    });

    return Boolean(
      hasAnswers ||
      (state.history || []).length ||
      (state.currentId && state.currentId !== startId)
    );
  }

  /* ---------------- Config helpers ---------------- */
  function indexQuestions(cfg) {
    const map = new Map();
    (cfg.questions || []).forEach((q) => {
      map.set(q.id, q);
      if (q.type === "question_group") {
        (q.items || []).forEach((item) => map.set(item.id, item));
      }
    });
    (cfg.results || []).forEach((r) => map.set(r.id, { type: "result", ...r }));
    return map;
  }

  function getQuestion(qmap, id) {
    return qmap.get(id) || null;
  }

  function getOption(q, value) {
    return (q?.options || []).find((o) => String(o.value) === String(value)) || null;
  }

  function getOptions(q, values) {
    const selected = Array.isArray(values) ? values : [];
    return selected
      .map((value) => getOption(q, value))
      .filter(Boolean);
  }

  function getFeatures(cfg) {
    const configured = cfg?.features || {};
    const questions = cfg?.questions || [];
    const hasPermitStep = questions.some((q) => q.type === "loading_lookup");
    const hasSubmitStep = questions.some((q) => q.type === "submit");
    const serviceArea = cfg?.serviceArea || {};
    const hasServiceAreaRules = Boolean((serviceArea.allowedZips || []).length || (serviceArea.allowedZipPrefixes || []).length);

    return {
      pricing: configured.pricing === undefined ? Boolean(cfg?.pricing) : Boolean(configured.pricing),
      permitLookup: configured.permitLookup === undefined ? hasPermitStep : Boolean(configured.permitLookup),
      serviceAreaFilter: configured.serviceAreaFilter === undefined ? hasServiceAreaRules : Boolean(configured.serviceAreaFilter),
      serviceTitanBooking: configured.serviceTitanBooking === undefined ? hasSubmitStep : Boolean(configured.serviceTitanBooking),
      recommendations: Boolean(configured.recommendations)
    };
  }

  function normalizeZip(value) {
    const match = String(value || "").match(/\d{5}/);
    return match ? match[0] : "";
  }

  function getServiceAreaConfig(cfg, sharedServiceArea) {
    const shared = sharedServiceArea || {};
    const local = cfg.serviceArea || {};
    const merged = { ...shared, ...local };

    if (Array.isArray(shared.allowedZips) && (!Array.isArray(local.allowedZips) || !local.allowedZips.length)) {
      merged.allowedZips = shared.allowedZips;
    }

    if (Array.isArray(shared.allowedZipPrefixes) && (!Array.isArray(local.allowedZipPrefixes) || !local.allowedZipPrefixes.length)) {
      merged.allowedZipPrefixes = shared.allowedZipPrefixes;
    }

    return merged;
  }

  function getServiceAreaStatus(cfg, answers, features, sharedServiceArea) {
    if (!features.serviceAreaFilter) return { checked: false, eligible: true };

    const serviceArea = getServiceAreaConfig(cfg, sharedServiceArea);
    const allowedZips = (serviceArea.allowedZips || []).map(normalizeZip).filter(Boolean);
    const allowedZipPrefixes = (serviceArea.allowedZipPrefixes || []).map((prefix) => String(prefix || "").trim()).filter(Boolean);

    if (!allowedZips.length && !allowedZipPrefixes.length) {
      if (serviceArea.loadFailed) {
        return {
          checked: true,
          eligible: true,
          zip: normalizeZip(answers.addr_zip),
          reason: "service_area_load_failed",
          title: serviceArea.outOfAreaTitle || "We could not verify your service area",
          message: serviceArea.outOfAreaMessage || "Please try again or contact us directly."
        };
      }

      return {
        checked: true,
        eligible: true,
        zip: normalizeZip(answers.addr_zip),
        reason: "service_area_rules_missing",
        title: serviceArea.outOfAreaTitle || "We could not verify your service area",
        message: serviceArea.outOfAreaMessage || "Please try again or contact us directly."
      };
    }

    const zip = normalizeZip(answers.addr_zip);
    if (!zip) return { checked: true, eligible: false, zip };

    const eligible = allowedZips.includes(zip) || allowedZipPrefixes.some((prefix) => zip.startsWith(prefix));
    return {
      checked: true,
      eligible,
      zip,
      title: serviceArea.outOfAreaTitle || "Unfortunately, we are not in your service area yet",
      message: serviceArea.outOfAreaMessage || "We are expanding soon. Please check back later."
    };
  }

  function getServiceAreaAnalyticsStatus(status) {
    if (!status?.checked) return "unchecked";
    return status.eligible ? "in_area" : "out_of_area";
  }

  function resetServiceAreaStatus(state) {
    state.meta.service_area_status = null;
    state.meta.service_area_sig = null;
  }

  function getStoredServiceAreaStatus(state) {
    const zip = normalizeZip(state.answers?.addr_zip);
    const status = state.meta?.service_area_status || null;
    const sig = state.meta?.service_area_sig || null;
    if (!zip || !status || sig !== zip) return null;
    return status;
  }

  let SERVICE_AREA_CACHE = null;
  let SERVICE_AREA_PROMISE = null;
  async function loadServiceAreaIfNeeded(features) {
    if (!features.serviceAreaFilter) return null;
    if (SERVICE_AREA_CACHE) return SERVICE_AREA_CACHE;
    if (!SERVICE_AREA_PROMISE) {
      SERVICE_AREA_PROMISE = (async () => {
        try {
          SERVICE_AREA_CACHE = await fetchJSON(addCacheBuster(getServiceAreaUrl(), "wh_service_area_v"));
        } catch (e) {
          console.warn("Service area failed to load:", e);
          SERVICE_AREA_CACHE = {
            loadFailed: true,
            outOfAreaTitle: "We could not verify your service area",
            outOfAreaMessage: "Please try again or contact us directly."
          };
        }
        return SERVICE_AREA_CACHE;
      })();
    }
    return SERVICE_AREA_PROMISE;
  }

  function buildReadableAnswers(cfg, qmap, answers) {
    const readable = [];

    for (const q of (cfg.questions || [])) {
      if (q.type === "single_select") {
        const value = answers[q.id];
        if (isEmpty(value)) continue;
        const opt = getOption(q, value);
        readable.push({
          questionId: q.id,
          question: q.title || q.id,
          value,
          answer: opt?.label || value
        });
      }

      if (q.type === "multi_select") {
        const values = Array.isArray(answers[q.id]) ? answers[q.id] : [];
        if (!values.length) continue;
        const labels = values.map((value) => getOption(q, value)?.label || value);
        readable.push({
          questionId: q.id,
          question: q.title || q.id,
          value: values,
          answer: labels.join(", ")
        });
      }

      if (q.type === "slider") {
        const value = answers[q.id];
        if (isEmpty(value)) continue;
        const unknownValue = q.unknown_value || q.unknownValue || "unknown";
        const isUnknown = isSliderUnknownValue(q, value);
        readable.push({
          questionId: q.id,
          question: q.title || q.id,
          value: isUnknown ? unknownValue : normalizeSliderValue(q, value),
          answer: isUnknown
            ? q.unknown_label || q.unknownLabel || "I don't know"
            : formatSliderValue(q, value)
        });
      }

      if (q.type === "form") {
        for (const field of (q.fields || [])) {
          if (CANONICAL_LEAD_FIELD_IDS.has(field.id)) continue;
          if (INTERNAL_ANSWER_IDS.has(field.id)) continue;
          const value = answers[field.id];
          if (isEmpty(value)) continue;
          readable.push({
            questionId: field.id,
            question: field.label || field.id,
            value,
            answer: value
          });
        }
      }

      if (q.type === "question_group") {
        for (const item of (q.items || [])) {
          const value = answers[item.id];
          if (isEmpty(value)) continue;
          const option = item.type === "single_select" ? getOption(item, value) : null;
          readable.push({
            questionId: item.id,
            question: item.label || item.title || item.id,
            value,
            answer: option?.label || value
          });
        }
      }
    }

    for (const [id, value] of Object.entries(answers || {})) {
      if (isEmpty(value) || CANONICAL_LEAD_FIELD_IDS.has(id) || INTERNAL_ANSWER_IDS.has(id)) continue;
      const known = readable.some((item) => item.questionId === id);
      if (!known && !getQuestion(qmap, id)) {
        readable.push({ questionId: id, question: id, value, answer: value });
      }
    }

    return readable;
  }

  function uniqueValues(values) {
    return [...new Set(values.filter(Boolean))];
  }

  function isSliderUnknownValue(q, value) {
    const unknownValue = q?.unknown_value || q?.unknownValue || "unknown";
    return (q?.allow_unknown === true || q?.allowUnknown === true)
      && String(value) === String(unknownValue);
  }

  function getSliderConfig(q) {
    const min = Number(q.min ?? 0) || 0;
    const max = Number(q.max ?? Math.max(min, 100)) || Math.max(min, 100);
    const step = Math.max(Number(q.step ?? 1) || 1, 1);
    const defaultValue = Number(q.default ?? q.default_value ?? q.defaultValue ?? min);

    return {
      min,
      max: Math.max(min, max),
      step,
      defaultValue
    };
  }

  function normalizeSliderValue(q, rawValue) {
    const slider = getSliderConfig(q);
    const raw = Number(rawValue);
    const fallback = Number.isFinite(slider.defaultValue) ? slider.defaultValue : slider.min;
    const value = Number.isFinite(raw) ? raw : fallback;
    const clamped = Math.min(slider.max, Math.max(slider.min, value));
    const stepsFromMin = Math.round((clamped - slider.min) / slider.step);
    const snapped = slider.min + (stepsFromMin * slider.step);

    return Math.min(slider.max, Math.max(slider.min, snapped));
  }

  function formatSliderValue(q, value) {
    const unit = q.unit || q.unit_label || q.unitLabel || "";
    const suffix = unit ? ` ${unit}` : "";
    return `${normalizeSliderValue(q, value)}${suffix}`;
  }

  function getAllNextQuestionIds(q, cfg) {
    if (!q) return [];

    const optionNextIds = (q.type === "single_select" || q.type === "multi_select")
      ? (q.options || []).map((opt) => opt.next)
      : [];
    const availabilityNextIds = q.type === "result" && q.availability
      ? Object.values(q.availability).map((availability) => availability?.next)
      : [];

    const nextIds = [...optionNextIds, q.next, ...(q.routes || []).map(r => r.next), ...availabilityNextIds].flatMap((nextId) => {
      if (nextId === "$winning_result") return (cfg.results || []).map((result) => result.id);
      return nextId;
    });

    return uniqueValues(nextIds);
  }

  function getResultById(cfg, id) {
    return (cfg.results || []).find((result) => String(result.id) === String(id)) || null;
  }

  function firstMatch(rules, answers) {
    return rules?.find(rule => matchesConditionMap(rule.when, answers));
  }

  function getChoiceNext(q, answers) {
    const route = firstMatch(q.routes, answers);
    if (route) return route.next;
    if (q.type === "single_select") return getOption(q, answers[q.id])?.next || q.next;
    return q.next || getOptions(q, answers[q.id]).find(opt => opt.next)?.next;
  }

  function getResultMessage(result, answers) {
    return firstMatch(result.messages, answers)?.message || result.message || "";
  }

  function getResultReasons(cfg, resultId, answers) {
    const used = new Set();
    const reasons = [];
    // Lead with evidence for the winner. Shared context fills the remaining slots.
    const rules = cfg.result_reasons?.rules || [];
    const specific = rules.filter(rule => rule.result && rule.result === resultId);
    const shared = rules.filter(rule => !rule.result);
    for (const rule of [...specific, ...shared]) {
      const keys = Object.keys(rule.when);
      if (keys.some(key => used.has(key)) || !matchesConditionMap(rule.when, answers)) continue;
      if (reasons.includes(rule.text)) continue;
      reasons.push(rule.text);
      keys.forEach(key => used.add(key));
      if (reasons.length === 4) break;
    }
    return reasons;
  }

  // Preserve Back-button drafts, but don't let an abandoned branch vote or personalize.
  function answersOnPath(cfg, state) {
    const visited = new Set([...state.history, state.currentId]);
    const answers = { ...state.answers };
    for (const q of cfg.questions) {
      if (visited.has(q.id)) continue;
      for (const item of q.type === "question_group" ? q.items : [q]) {
        if (["multi_select", "single_select", "slider"].includes(item.type)) delete answers[item.id];
      }
    }
    return answers;
  }

  function getResultScores(cfg, answers) {
    const scores = {};

    for (const result of (cfg.results || [])) {
      if (result?.id) scores[result.id] = 0;
    }

    const scoreQuestions = (cfg.questions || []).flatMap((question) => (
      question.type === "question_group" ? (question.items || []) : [question]
    ));

    for (const q of scoreQuestions) {
      const values = q.type === "multi_select"
        ? (Array.isArray(answers[q.id]) ? answers[q.id] : [])
        : [answers[q.id]];

      for (const opt of getOptions(q, values).filter((option) => isOptionVisible(option, answers))) {
        for (const [resultId, points] of Object.entries(opt.scores || {})) {
          scores[resultId] = (Number(scores[resultId]) || 0) + (Number(points) || 0);
        }
      }

      if (q.type === "slider" && !isEmpty(answers[q.id]) && !isSliderUnknownValue(q, answers[q.id])) {
        const sliderValue = normalizeSliderValue(q, answers[q.id]);
        const scoreRange = (q.score_ranges || q.scoreRanges || []).find((range) => {
          const min = range.min === undefined ? -Infinity : Number(range.min);
          const max = range.max === undefined ? Infinity : Number(range.max);
          return sliderValue >= min && sliderValue <= max;
        });

        for (const [resultId, points] of Object.entries(scoreRange?.scores || {})) {
          scores[resultId] = (Number(scores[resultId]) || 0) + (Number(points) || 0);
        }
      }
    }

    return scores;
  }

  function getWinningResultId(cfg, answers) {
    return getWinningResultOutcome(cfg, answers).winnerId;
  }

  function getWinningResultOutcome(cfg, answers) {
    const scores = getResultScores(cfg, answers);
    const results = (cfg.results || []).filter((result) => isOptionVisible(result, answers));
    let winningScore = -Infinity;
    const tiedResultIds = [];

    for (const result of results) {
      const score = Number(scores[result.id]) || 0;
      if (score > winningScore) {
        winningScore = score;
        tiedResultIds.length = 0;
        tiedResultIds.push(result.id);
      } else if (score === winningScore) {
        tiedResultIds.push(result.id);
      }
    }

    const isTie = tiedResultIds.length > 1;
    const tiedResults = tiedResultIds
      .map((id) => getResultById(cfg, id))
      .filter(Boolean);
    const tieWinner = isTie
      ? tiedResults.reduce((best, result) => {
        const bestPriority = Number(best?.tie_priority ?? best?.tiePriority ?? 0) || 0;
        const resultPriority = Number(result?.tie_priority ?? result?.tiePriority ?? 0) || 0;
        return resultPriority > bestPriority ? result : best;
      }, tiedResults[0] || null)
      : null;
    const winnerId = tieWinner?.id || tiedResultIds[0] || null;
    const tieBreakerReason = isTie
      ? tieWinner?.tie_breaker_reason || tieWinner?.tieBreakerReason || null
      : null;

    return { winnerId, scores, isTie, tiedResultIds, tieBreakerReason };
  }

  function isProgressCountedQuestion(q) {
    return !!q && q.progress_counted !== false && PROGRESS_COUNTED_TYPES.has(q.type);
  }

  function longestCountedPathFrom(qmap, cfg, id, seen = new Set()) {
    const q = getQuestion(qmap, id);
    if (!q || seen.has(id)) return 0;

    const nextSeen = new Set(seen);
    nextSeen.add(id);

    const ownStep = isProgressCountedQuestion(q) ? 1 : 0;
    const nextIds = getAllNextQuestionIds(q, cfg);
    const longestNext = nextIds.reduce(
      (longest, nextId) => Math.max(longest, longestCountedPathFrom(qmap, cfg, nextId, nextSeen)),
      0
    );

    return ownStep + longestNext;
  }

  function calculateProgress(qmap, cfg, state) {
    const q = getQuestion(qmap, state.currentId);
    const completedHistory = (state.history || []).reduce((count, id) => {
      return count + (isProgressCountedQuestion(getQuestion(qmap, id)) ? 1 : 0);
    }, 0);

    if (q?.type === "result" && getAllNextQuestionIds(q, cfg).length === 0) {
      const total = Math.max(completedHistory, 1);
      return { completed: total, currentStep: total, total, percent: 100 };
    }

    const completed = completedHistory;
    const remaining = longestCountedPathFrom(qmap, cfg, state.currentId);

    const total = Math.max(completed + remaining, completed, 1);
    const currentStep = isProgressCountedQuestion(q)
      ? Math.min(completed + 1, total)
      : Math.min(Math.max(completed, 1), total);
    const percent = Math.max(0, Math.min(100, Math.round((completed / total) * 100)));

    return { completed, currentStep, total, percent };
  }

  function renderProgress(progress, previousPercent) {
    const progressScale = Math.max(0, Math.min(1, progress.percent / 100));
    const previousScale = Number.isFinite(previousPercent)
      ? Math.max(0, Math.min(1, previousPercent / 100))
      : progressScale;
    return mk("div", { class: "quiz_progress-wrap" }, [
      mk("div", { class: "quiz_form-progress", role: "progressbar", "aria-valuemin": 0, "aria-valuemax": 100, "aria-valuenow": progress.percent }, [
        mk("div", { class: "quiz_form-progress-indicator", "data-progress-scale": progressScale, style: `transform:scaleX(${previousScale})` })
      ]),
      mk("div", { class: "quiz_progress-meta" }, [`Step ${progress.currentStep} of ${progress.total}`])
    ]);
  }

  /* ---------------- Pricing ---------------- */
  function getPriceConfig(cfg) {
    const pricing = cfg?.pricing || {};
    const range = pricing.range || {};
    const safety = pricing.safety || {};

    return {
      roundTo: Number(range.round_to ?? range.roundTo ?? safety.round_to ?? safety.roundTo ?? 25) || 25,
      lowMultiplier: Number(range.low_multiplier ?? range.lowMultiplier ?? range.lowPercent ?? 0.9) || 0.9,
      highMultiplier: Number(range.high_multiplier ?? range.highMultiplier ?? range.highPercent ?? 1.08) || 1.08,
      preferExplicitRange: range.prefer_explicit !== false && range.preferExplicit !== false,
      forceGeneratedRange: range.force_generated === true || range.forceGenerated === true
    };
  }

  function roundPrice(value, roundTo) {
    const amount = Number(value) || 0;
    const increment = Number(roundTo) || 25;
    return Math.round(amount / increment) * increment;
  }

  function getOptionPrice(opt, answers) {
    const price = opt?.pricing || opt?.price || null;
    if (!price) return null;

    const quantityAnswerId = price.quantity_answer_id || price.quantityAnswerId;
    const quantity = quantityAnswerId ? (Number(answers?.[quantityAnswerId]) || 0) : 1;
    const exactPerUnit = Number(price.exact_per_unit ?? price.exactPerUnit ?? price.per_unit ?? price.perUnit ?? 0) || 0;
    const baseExact = Number(price.base_exact ?? price.baseExact ?? 0) || 0;
    const fixedExact = exactPerUnit ? 0 : (Number(price.exact ?? price.high ?? price.low ?? 0) || 0);
    const hasLow = price.low !== undefined && price.low !== null;
    const hasHigh = price.high !== undefined && price.high !== null;
    const hasLowPerUnit = price.low_per_unit !== undefined || price.lowPerUnit !== undefined;
    const hasHighPerUnit = price.high_per_unit !== undefined || price.highPerUnit !== undefined;
    const exact = baseExact + fixedExact + (quantity * exactPerUnit);
    const low = hasLowPerUnit
      ? (Number(price.base_low ?? price.baseLow ?? 0) || 0) + (quantity * (Number(price.low_per_unit ?? price.lowPerUnit) || 0))
      : hasLow
        ? Number(price.low) || 0
        : null;
    const high = hasHighPerUnit
      ? (Number(price.base_high ?? price.baseHigh ?? 0) || 0) + (quantity * (Number(price.high_per_unit ?? price.highPerUnit) || 0))
      : hasHigh
        ? Number(price.high) || 0
        : null;

    return {
      exact,
      low,
      high,
      quantity,
      hasExplicitRange: hasLow && hasHigh
        || (hasLowPerUnit && hasHighPerUnit)
    };
  }

  function getSliderPrice(q, value) {
    const price = q?.pricing || q?.price || null;
    if (!price || isSliderUnknownValue(q, value)) return null;

    const quantity = normalizeSliderValue(q, value);
    const exactPerUnit = Number(price.exact_per_unit ?? price.exactPerUnit ?? price.per_unit ?? price.perUnit ?? 0) || 0;
    const baseExact = Number(price.base_exact ?? price.baseExact ?? 0) || 0;
    const fixedExact = exactPerUnit ? 0 : (Number(price.exact ?? 0) || 0);
    const exact = baseExact + fixedExact + (quantity * exactPerUnit);

    const hasLowPerUnit = price.low_per_unit !== undefined || price.lowPerUnit !== undefined;
    const hasHighPerUnit = price.high_per_unit !== undefined || price.highPerUnit !== undefined;
    const hasLow = price.low !== undefined && price.low !== null;
    const hasHigh = price.high !== undefined && price.high !== null;
    const low = hasLowPerUnit
      ? (Number(price.base_low ?? price.baseLow ?? 0) || 0) + (quantity * (Number(price.low_per_unit ?? price.lowPerUnit) || 0))
      : hasLow
        ? Number(price.low) || 0
        : null;
    const high = hasHighPerUnit
      ? (Number(price.base_high ?? price.baseHigh ?? 0) || 0) + (quantity * (Number(price.high_per_unit ?? price.highPerUnit) || 0))
      : hasHigh
        ? Number(price.high) || 0
        : null;

    return {
      exact,
      low,
      high,
      quantity,
      hasExplicitRange: low !== null && high !== null
    };
  }

  function getPreviewPrice(cfg, answers) {
    const preview = cfg?.pricing?.preview || null;
    if (!preview) return null;

    const price = getOptionPrice({ pricing: preview }, answers);
    if (!price || !price.exact) return null;

    return {
      exact: price.exact,
      explicitLow: price.low ?? 0,
      explicitHigh: price.high ?? 0,
      hasPricedItems: true,
      hasCompleteExplicitRange: price.hasExplicitRange,
      items: []
    };
  }

  function getStartingPriceRanges(cfg) {
    const ranges = cfg?.pricing?.starting_ranges || cfg?.pricing?.startingRanges || [];
    return Array.isArray(ranges) ? ranges.filter((range) => range?.label) : [];
  }

  function hasEnoughPricingEvidence(cfg, state) {
    const minimum = Number(
      cfg?.pricing?.personalize_after_submitted_answers
      ?? cfg?.pricing?.personalizeAfterSubmittedAnswers
      ?? 0
    ) || 0;
    if (minimum <= 0) return true;

    const submittedIds = new Set(state.history || []);
    const submittedAnswerCount = (cfg.questions || []).filter((question) => (
      submittedIds.has(question.id)
      && ["single_select", "multi_select", "slider"].includes(question.type)
      && !isEmpty(state.answers[question.id])
    )).length;

    return submittedAnswerCount >= minimum;
  }

  function shouldShowOptionPriceImpacts(cfg, question) {
    const questionSetting = question?.show_price_impacts ?? question?.showPriceImpacts;
    if (questionSetting !== undefined) return questionSetting === true;

    return (
      cfg?.pricing?.show_option_price_impacts === true
      || cfg?.pricing?.showOptionPriceImpacts === true
    );
  }

  function getOptionPriceImpact(cfg, question, option) {
    if (!shouldShowOptionPriceImpacts(cfg, question)) return null;

    const explicitLabel = option?.price_impact_label || option?.priceImpactLabel;
    if (explicitLabel) return { label: explicitLabel, tone: "neutral" };

    const price = option?.pricing || option?.price;
    if (!price) return null;

    const hasExplicitRange = price.low !== undefined && price.high !== undefined;
    if (hasExplicitRange) {
      const low = Number(price.low) || 0;
      const high = Number(price.high) || 0;
      if (low || high) {
        return {
          label: `Estimated impact +$${money(low)}-$${money(high)}`,
          tone: "increase"
        };
      }
    }

    if (price.exact === undefined || price.exact === null) return null;
    const exact = Number(price.exact) || 0;
    if (!exact) return null;

    return exact > 0
      ? { label: `Adds about $${money(exact)}`, tone: "increase" }
      : { label: `Reduces by about $${money(Math.abs(exact))}`, tone: "savings" };
  }

  function getActivePricingResult(cfg, state) {
    const models = cfg?.pricing?.models || {};
    if (!Object.keys(models).length && !(cfg.results || []).some((result) => result?.pricing)) return null;

    if (state.meta?.selected_result_source === "direct") {
      return getResultById(cfg, state.meta.selected_result_id);
    }

    if (!hasEnoughPricingEvidence(cfg, state)) return null;

    const outcome = getWinningResultOutcome(cfg, state.answers);
    const hasScoreSignal = Object.values(outcome.scores || {}).some((score) => Number(score) !== 0);
    return hasScoreSignal ? getResultById(cfg, outcome.winnerId) : null;
  }

  function getResultModelPrice(cfg, state) {
    const result = getActivePricingResult(cfg, state);
    if (!result) return null;

    const modelId = result.pricing_model || result.pricingModel || result.id;
    const model = result.pricing || cfg?.pricing?.models?.[modelId] || null;
    const pricingAnswers = { ...state.answers };
    const quantityAnswerId = model?.quantity_answer_id || model?.quantityAnswerId;
    if (quantityAnswerId && isEmpty(pricingAnswers[quantityAnswerId])) {
      const quantityQuestion = (cfg.questions || []).find((question) => question.id === quantityAnswerId);
      if (quantityQuestion?.type === "slider") {
        pricingAnswers[quantityAnswerId] = getSliderConfig(quantityQuestion).defaultValue;
      }
    }
    const price = getOptionPrice({ pricing: model }, pricingAnswers);
    return price ? { result, modelId, price } : null;
  }

  function calculatePrice(cfg, qmap, state) {
    let exact = 0;
    let explicitLow = 0;
    let explicitHigh = 0;
    let hasPricedItems = false;
    let hasMissingRange = false;
    const items = [];

    const resultModel = getResultModelPrice(cfg, state);
    if (resultModel) {
      const { result, modelId, price } = resultModel;
      hasPricedItems = true;
      exact += price.exact;

      if (price.hasExplicitRange) {
        explicitLow += price.low;
        explicitHigh += price.high;
      } else {
        hasMissingRange = true;
      }

      items.push({
        qid: result.id,
        questionId: result.id,
        question: "Likely project scope",
        value: modelId,
        label: result.title || result.id,
        exact: price.exact,
        low: price.low,
        high: price.high,
        quantity: price.quantity,
        hasExplicitRange: price.hasExplicitRange,
        source: "result_model"
      });
    }

    const priceQuestions = (cfg.questions || []).flatMap((question) => (
      question.type === "question_group" ? (question.items || []) : [question]
    ));

    for (const q of priceQuestions) {
      if (q.type !== "single_select" && q.type !== "multi_select") continue;
      const values = q.type === "multi_select"
        ? (Array.isArray(state.answers[q.id]) ? state.answers[q.id] : [])
        : [state.answers[q.id]];

      for (const v of values) {
        if (isEmpty(v)) continue;

        const opt = getOption(q, v);
        if (!opt || !isOptionVisible(opt, state.answers)) continue;
        const price = getOptionPrice(opt, state.answers);
        if (!price) continue;

        hasPricedItems = true;
        exact += price.exact;

        if (price.hasExplicitRange) {
          explicitLow += price.low;
          explicitHigh += price.high;
        } else {
          hasMissingRange = true;
        }

        items.push({
          qid: q.id,
          questionId: q.id,
          question: q.title || q.label || q.id,
          value: v,
          label: opt.label || opt.value || String(v),
          exact: price.exact,
          low: price.low,
          high: price.high,
          quantity: price.quantity,
          hasExplicitRange: price.hasExplicitRange,
          source: "answer"
        });
      }
    }

    for (const q of (cfg.questions || [])) {
      if (q.type !== "slider") continue;
      if (isEmpty(state.answers[q.id])) continue;

      const price = getSliderPrice(q, state.answers[q.id]);
      if (!price) continue;

      hasPricedItems = true;
      exact += price.exact;

      if (price.hasExplicitRange) {
        explicitLow += price.low;
        explicitHigh += price.high;
      } else {
        hasMissingRange = true;
      }

      items.push({
        qid: q.id,
        questionId: q.id,
        question: q.title || q.id,
        value: price.quantity,
        label: formatSliderValue(q, price.quantity),
        exact: price.exact,
        low: price.low,
        high: price.high,
        hasExplicitRange: price.hasExplicitRange,
        source: "slider"
      });
    }

    if (state.meta.permit_done && state.meta.permit_sig === computeAddressSig(cfg, state.answers)) {
      const fee = Number(state.answers.permit_fee_usd || 0) || 0;
      if (fee) {
        exact += fee;
        explicitLow += fee;
        explicitHigh += fee;
        items.push({
          qid: "permit_fee_usd",
          questionId: "permit_fee_usd",
          question: "Permit",
          value: "permit_fee",
          label: "Permit fee",
          exact: fee,
          low: fee,
          high: fee,
          hasExplicitRange: true,
          source: "permit"
        });
      }

      if (state.answers.expansion_tank_required === true) {
        const addon = Number(cfg?.pricing?.lookup_addons?.expansion_tank_required || 0) || 0;
        if (addon) {
          exact += addon;
          explicitLow += addon;
          explicitHigh += addon;
          items.push({
            qid: "expansion_tank_required",
            questionId: "expansion_tank_required",
            question: "Code requirement",
            value: "expansion_tank_required",
            label: "Expansion tank required",
            exact: addon,
            low: addon,
            high: addon,
            hasExplicitRange: true,
            source: "permit"
          });
        }
      }
    }

    return {
      exact,
      explicitLow,
      explicitHigh,
      hasPricedItems,
      hasCompleteExplicitRange: hasPricedItems && !hasMissingRange,
      items
    };
  }

  function generatePriceRange(cfg, price) {
    const priceConfig = getPriceConfig(cfg);
    const exact = roundPrice(price?.exact || 0, priceConfig.roundTo);
    const canUseExplicitRange =
      priceConfig.preferExplicitRange &&
      !priceConfig.forceGeneratedRange &&
      price?.hasCompleteExplicitRange;

    if (!exact) {
      return { low: 0, high: 0, exact, source: "empty" };
    }

    if (canUseExplicitRange) {
      const low = roundPrice(price.explicitLow, priceConfig.roundTo);
      const high = roundPrice(price.explicitHigh, priceConfig.roundTo);
      return {
        low: Math.min(low, high),
        high: Math.max(low, high),
        exact,
        source: "explicit"
      };
    }

    const low = roundPrice(exact * priceConfig.lowMultiplier, priceConfig.roundTo);
    const high = roundPrice(exact * priceConfig.highMultiplier, priceConfig.roundTo);
    return {
      low: Math.min(low, high),
      high: Math.max(low, high),
      exact,
      source: "generated"
    };
  }

  function sumPricing(cfg, qmap, state) {
    const results = cfg.results || [];
    if (results.some((result) => result.suppress_pricing === true)) {
      const resultId = state.meta?.selected_result_source === "direct"
        ? state.meta.selected_result_id
        : getWinningResultId(cfg, state.answers);
      if (results.some((result) => result.id === resultId && result.suppress_pricing === true)) {
        return { low: 0, high: 0, exact: 0, items: [], suppressed: true };
      }
    }

    const price = calculatePrice(cfg, qmap, state);
    const previewPrice = price.hasPricedItems ? null : getPreviewPrice(cfg, state.answers);
    const displayPrice = previewPrice || price;
    const range = generatePriceRange(cfg, displayPrice);

    if (previewPrice && range.source !== "empty") {
      range.source = `preview_${range.source}`;
    }

    return {
      low: range.low,
      high: range.high,
      exact: range.exact,
      items: price.items,
      range,
      price,
      isPreview: Boolean(previewPrice),
      startingRanges: !price.hasPricedItems && !previewPrice ? getStartingPriceRanges(cfg) : []
    };
  }

  function getPriceDisplayState(cfg, state, pricing) {
    const disclaimer = cfg?.result_copy?.disclaimer || "";
    const rangeSubtext = cfg?.pricing?.range?.subtext || cfg?.pricing?.range?.sub_text || (
      cfg?.address_gate_id || cfg?.addressGateId
        ? "Range updates as you go. Add your address to get an exact number."
        : "Range updates as you go."
    );
    const addrSig = computeAddressSig(cfg, state.answers);
    const afterAddressSubmit = state.meta.address_submitted_sig && state.meta.address_submitted_sig === addrSig;
    const exactReady =
      afterAddressSubmit &&
      state.meta.permit_done &&
      state.meta.permit_sig === addrSig;
    const isOnAddressGate = state.currentId === cfg.address_gate_id;

    if (pricing?.startingRanges?.length) {
      return {
        mode: "scenarios",
        label: cfg?.pricing?.starting_ranges_label || cfg?.pricing?.startingRangesLabel || "Typical Project Ranges",
        value: "",
        sub: cfg?.pricing?.starting_ranges_subtext || cfg?.pricing?.startingRangesSubtext || "Answer a few questions to see which scope best fits your home.",
        scenarios: pricing.startingRanges,
        disclaimer
      };
    }

    if (!pricing || (pricing.low === 0 && pricing.high === 0 && pricing.exact === 0)) {
      return {
        mode: "empty",
        label: "Estimated Range",
        value: "-",
        sub: pricing?.suppressed ? "Your setup needs a closer look before we can price it." : "Answer a few questions to see your range.",
        disclaimer
      };
    }

    if (exactReady && !isOnAddressGate) {
      return {
        mode: "exact",
        label: "Exact Total",
        value: `$${money(pricing.exact)}`,
        sub: "Exact price shown after address verification.",
        disclaimer
      };
    }

    return {
      mode: "range",
      label: "Estimated Range",
      value: `$${money(pricing.low)}-$${money(pricing.high)}`,
      sub: rangeSubtext,
      disclaimer
    };
  }

  function parseCurrencyAmount(value) {
    const normalized = String(value ?? "").replace(/[^0-9.-]/g, "");
    const amount = Number(normalized);
    return Number.isFinite(amount) ? amount : 0;
  }

  function getQuoteComparison(cfg, state, pricing) {
    const fieldId = cfg?.pricing?.quote_answer_id || cfg?.pricing?.quoteAnswerId;
    const quote = fieldId ? parseCurrencyAmount(state.answers?.[fieldId]) : 0;
    if (!quote || !pricing?.low || !pricing?.high) return null;

    if (quote < pricing.low) {
      return {
        status: "below",
        title: "Your quote is below the expected range",
        message: "That may be a good price, but confirm that the quoted scope includes the same work, permits, and restoration described here."
      };
    }

    if (quote > pricing.high) {
      return {
        status: "above",
        title: "Your quote is above the expected range",
        message: "The quote may include conditions we cannot see here. Ask whether it includes additional damaged pipe, tunneling, hardscape restoration, or right-of-way work."
      };
    }

    return {
      status: "within",
      title: "Your quote is within the expected range",
      message: "Based on the scope you described, the quoted price appears consistent with this planning estimate."
    };
  }

  /* ---------------- Validation ---------------- */
  function validateField(field, rawValue) {
    const v = rawValue == null ? "" : String(rawValue);
    const fieldType = field.type || field.input_type || "text";

    if (field.required && isEmpty(v)) return { ok: false, msg: "Required" };

    if (!isEmpty(v) && fieldType === "phone") {
      if (normalizePhone(v).length < (field.min_digits || 10)) return { ok: false, msg: "Enter a valid phone" };
    }

    if (!isEmpty(v) && fieldType === "email") {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v)) return { ok: false, msg: "Enter a valid email" };
    }

    if (!isEmpty(v) && field.pattern) {
      const re = new RegExp(field.pattern);
      if (!re.test(v)) return { ok: false, msg: field.pattern_msg || "Invalid format" };
    }

    if (!isEmpty(v) && fieldType === "number") {
      const number = Number(v);
      if (!Number.isFinite(number)) return { ok: false, msg: "Enter a valid number" };
      if (field.min !== undefined && number < Number(field.min)) return { ok: false, msg: `Enter ${field.min} or more` };
      if (field.max !== undefined && number > Number(field.max)) return { ok: false, msg: `Enter ${field.max} or less` };
    }

    return { ok: true, msg: "" };
  }

  function applyQuestionDefaults(q, answers) {
    if (q?.type !== "form") return false;

    let changed = false;
    for (const field of q.fields || []) {
      if (Object.prototype.hasOwnProperty.call(answers, field.id)) continue;
      const defaultValue = field.default_value ?? field.defaultValue ?? field.default;
      if (defaultValue === undefined || defaultValue === null) continue;
      answers[field.id] = String(defaultValue);
      changed = true;
    }
    return changed;
  }

  function isQuestionComplete(q, answers) {
    if (!q) return true;

    if (q.type === "single_select") return !isEmpty(answers[q.id]);

    if (q.type === "multi_select") {
      const values = Array.isArray(answers[q.id]) ? answers[q.id] : [];
      const configuredMin = q.min_selected ?? q.minSelected;
      const min = configuredMin === 0 ? 0 : Number(configuredMin) || 1;
      return values.length >= min;
    }

    if (q.type === "slider") return !isEmpty(answers[q.id]);

    if (q.type === "form") {
      for (const f of q.fields || []) {
        const r = validateField(f, answers[f.id]);
        if (!r.ok) return false;
      }
      return true;
    }

    if (q.type === "question_group") {
      for (const item of q.items || []) {
        if (item.type === "single_select") {
          if (item.required !== false && isEmpty(answers[item.id])) return false;
          continue;
        }

        const field = {
          ...item,
          required: item.required !== false,
          input_type: item.input_type || item.type || "text"
        };
        if (!validateField(field, answers[item.id]).ok) return false;
      }
      return true;
    }

    return true;
  }

  /* ---------------- Address invalidation ---------------- */
  function invalidatePermit(cfg, state) {
    state.meta.permit_done = false;
    state.meta.permit_sig = null;
    state.meta.address_submitted_sig = null;

    ["permit_fee_usd", "expansion_tank_required", "municipality_city", "municipality_found"].forEach((k) => delete state.answers[k]);
  }

  /* ---------------- Lookup runner ---------------- */
  async function runPermitLookup(cfg, state, lookupQuestion) {
    const muni = await loadMunicipalities();
    const city = normalizeCityName(state.answers.addr_city, muni);
    const row = muni?.cities?.[city] || null;

    const mapping = lookupQuestion?.lookup?.write_to || {};
    for (const [rowKey, answerKey] of Object.entries(mapping)) {
      state.answers[answerKey] = row ? row[rowKey] : null;
    }
    state.answers.municipality_city = row ? city : city || null;
    state.answers.municipality_found = !!row;

    state.meta.permit_done = true;
    state.meta.permit_sig = computeAddressSig(cfg, state.answers);
  }

  /* ---------------- Rendering ---------------- */
  async function boot() {
    const mount = document.getElementById(MOUNT_ID);
    if (!mount || mount.dataset.estimatorBooted) return;
    mount.dataset.estimatorBooted = "true";
    mount.classList.add("wh-estimator");

    let cfg, qmap;
    try {
      cfg = await fetchJSON(getConfigUrl());
      qmap = indexQuestions(cfg);
    } catch (e) {
      console.error(e);
      delete mount.dataset.estimatorBooted;
      mount.innerHTML = "<p>Error loading configuration. Check console.</p>";
      return;
    }

    const features = getFeatures(cfg);
    const estimatorId = cfg.estimatorId || cfg.meta?.estimatorId || "default";
    mount.dataset.estimatorId = estimatorId;
    const quizName = cfg.quizName || cfg.title || cfg.meta?.serviceName || estimatorId;
    const quizSlug = window.location?.pathname?.match(/^\/quizzes\/([a-z0-9-]+)\/?$/i)?.[1] || estimatorId;
    const track = (name, details = {}) => trackEstimatorEvent(name, {
      estimatorId,
      quiz_slug: quizSlug,
      quiz_name: quizName,
      config_version: cfg.version || cfg.meta?.version || "",
      ...details
    });
    track("estimator_loaded", {
      has_cover: hasCover(cfg),
      pricing_enabled: features.pricing === true
    });
    loadServiceAreaIfNeeded(features);
    const state = loadEstimatorState(cfg, qmap);
    const usesRules = cfg.questions.some(q => q.routes) || cfg.results?.some(r => r.messages);
    const decisionAnswers = () => usesRules ? answersOnPath(cfg, state) : state.answers;

    if (!state.currentId) state.currentId = cfg.start || (cfg.questions?.[0]?.id ?? null);
    if (!state.currentId) {
      mount.innerHTML = "<p>No questions configured.</p>";
      return;
    }

    let renderQueued = false;
    let lastRenderedStepId = null;
    let lastRenderedProgressPercent = null;
    let lastTrackedStepId = null;
    const scheduleRender = () => {
      if (renderQueued) return;
      renderQueued = true;
      requestAnimationFrame(() => {
        renderQueued = false;
        render();
      });
    };

    function animateProgressBar(progress) {
      const bar = mount.querySelector(".quiz_form-progress-indicator");
      if (!bar) return;

      const targetScale = bar.dataset.progressScale || String(Math.max(0, Math.min(1, progress.percent / 100)));
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          bar.style.transform = `scaleX(${targetScale})`;
        });
      });
      lastRenderedProgressPercent = progress.percent;
    }

    async function updateServiceAreaStatus() {
      const sharedServiceArea = await loadServiceAreaIfNeeded(features);
      const status = getServiceAreaStatus(cfg, state.answers, features, sharedServiceArea);
      state.meta.service_area_status = status;
      state.meta.service_area_sig = normalizeZip(state.answers.addr_zip);
      saveState(state, cfg);
      return status;
    }

    function getResultAvailabilityBlock(result) {
      if (!result?.availability) return null;

      const status = getStoredServiceAreaStatus(state);
      if (!status?.checked) return result.availability.default || null;

      return status.eligible
        ? result.availability.in_area || result.availability.inArea || result.availability.default || null
        : result.availability.out_of_area || result.availability.outOfArea || result.availability.default || null;
    }

    function getEffectiveNextId(q) {
      if (q?.type === "result") {
        const availability = getResultAvailabilityBlock(q);
        if (availability && Object.prototype.hasOwnProperty.call(availability, "next")) {
          return availability.next || null;
        }
      }

      return q?.next || null;
    }

    function getEffectiveNextLabel(q, fallback) {
      if (q?.type === "result") {
        const availability = getResultAvailabilityBlock(q);
        return availability?.next_label || availability?.nextLabel || q.next_label || fallback;
      }

      return q?.next_label || fallback;
    }

    function formatResultText(text, result) {
      if (!text) return "";

      const status = getStoredServiceAreaStatus(state);
      const tokens = {
        selected_result_title: result?.title || "",
        selected_result_message: result ? getResultMessage(result, decisionAnswers()) : "",
        addr_zip: state.answers.addr_zip || "",
        service_area_zip: status?.zip || ""
      };

      return String(text).replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_match, key) => tokens[key] || "");
    }

    function computePreviewLabel(pr) {
      return getPriceDisplayState(cfg, state, pr);
    }

    function setChoiceActive(optionEl, inputEl, active) {
      optionEl.classList.toggle("is-input-active", active);
      optionEl.classList.toggle("active", active);
      if (inputEl) inputEl.checked = active;
    }

    function renderSelectDropdown(q, content, ui) {
      const opts = getVisibleOptions(q, state.answers);
      let currentValue = state.answers[q.id] || "";
      if (!isEmpty(currentValue) && !opts.some((opt) => String(opt.value) === String(currentValue))) {
        delete state.answers[q.id];
        currentValue = "";
        saveState(state, cfg);
      }
      const selectEl = mk("select", {
        class: "quiz_group-select",
        "aria-label": q.label || q.title || q.id,
        onChange: (event) => {
          state.answers[q.id] = event.target.value;
          saveState(state, cfg);
          ui?.updateNextDisabled();
          if (cfg?.pricing?.update_on_answer_submit_only !== true) ui?.updatePreview();
        }
      }, [
        mk("option", {
          value: "",
          disabled: true,
          selected: isEmpty(currentValue)
        }, [q.placeholder || "Choose one"]),
        opts.map((option) => mk("option", {
          value: option.value,
          selected: String(currentValue) === String(option.value)
        }, [option.label || option.value]))
      ]);
      content.appendChild(selectEl);
    }

    function renderSingleSelect(q, content, ui, explicitLayout = null) {
      const opts = getVisibleOptions(q, state.answers);
      const currentValue = state.answers[q.id];
      if (!isEmpty(currentValue) && !opts.some((opt) => String(opt.value) === String(currentValue))) {
        delete state.answers[q.id];
        saveState(state, cfg);
      }
      const layout = explicitLayout || resolveChoiceLayout(q);
      if (layout === "select") {
        renderSelectDropdown(q, content, ui);
        return;
      }

      const hasImages = opts.some((o) => !!o.image_url);
      const layoutClass = layout
        ? ` quiz_layout--${layout.replace("_", "-")}`
        : (hasImages ? " has-images" : "");
      const wrap = mk("div", {
        class: `quiz-options-wrapper${layoutClass}`,
        role: "radiogroup",
        "aria-label": q.label || q.title || "Choose an option"
      });

      opts.forEach((opt) => {
        const active = String(state.answers[q.id]) === String(opt.value);
        const optionImageUrl = resolveAssetUrl(opt.image_url);
        const optionImageAlt = getOptionImageAlt(opt);
        const optionBadge = getOptionBadge(opt);
        const optionTooltip = getOptionTooltip(opt);
        const optionDescription = getOptionDescription(opt);
        const optionPriceImpact = getOptionPriceImpact(cfg, q, opt);
        const isTextFallback = layout === "image_grid" && !optionImageUrl;
        let optionEl;
        let inputEl;
        const selectOption = (event) => {
          if (event?.type === "click") event.preventDefault();

          state.answers[q.id] = String(opt.value);
          wrap.querySelectorAll(".quiz-option").forEach((el) => {
            setChoiceActive(el, el.querySelector("input"), false);
          });
          setChoiceActive(optionEl, inputEl, true);
          saveState(state, cfg);
          ui?.updateNextDisabled();
          if (cfg?.pricing?.update_on_answer_submit_only !== true) ui?.updatePreview();
        };

        inputEl = mk("input", {
          class: "wh_choice-native-radio",
          type: "radio",
          name: `wh_${q.id}`,
          value: opt.value,
          checked: active,
          onChange: selectOption
        });

        const optionClasses = [
          "quiz-option",
          "choice",
          active ? "is-input-active active" : "",
          optionImageUrl ? "has-image" : "",
          optionBadge ? "has-badge" : "",
          isTextFallback ? "quiz-option--text-fallback" : ""
        ].filter(Boolean).join(" ");

        optionEl = mk("div", {
          class: optionClasses,
          onClick: selectOption
        }, [
          mk("label", { class: "wh_choice-radio" }, [
            inputEl,
            mk("span", { class: "wh_choice-radio-button", "aria-hidden": "true" }),
            optionBadge ? mk("span", { class: "quiz_option-badge", "aria-hidden": "true" }, [optionBadge]) : null,
            mk("div", { class: "wh_choice-content" }, [
              mk("div", { class: "quiz_option-label" }, [opt.label, optionTooltip ? tooltip(optionTooltip) : null]),
              optionDescription && layout !== "image_grid"
                ? mk("div", { class: "quiz_option-description" }, [optionDescription])
                : null,
              optionPriceImpact ? mk("div", {
                class: `quiz_option-price-impact is-${optionPriceImpact.tone}`
              }, [optionPriceImpact.label]) : null
            ]),
            optionImageUrl ? mk("div", { class: "quiz_option-img-wrapper" }, [
              mk("img", { class: "quiz_option-img", src: optionImageUrl, alt: optionImageAlt, loading: "lazy" })
            ]) : null
          ])
        ]);

        wrap.appendChild(optionEl);
      });

      content.appendChild(wrap);
    }

    function renderMultiSelect(q, content, ui, explicitLayout = null) {
      const opts = getVisibleOptions(q, state.answers);
      const choices = new Map();
      const rawSelectedValues = Array.isArray(state.answers[q.id]) ? state.answers[q.id] : [];
      const selectedValues = rawSelectedValues.filter((value) => opts.some((opt) => String(opt.value) === String(value)));
      if (selectedValues.length !== rawSelectedValues.length) {
        state.answers[q.id] = selectedValues;
        saveState(state, cfg);
      }
      const max = Number(q.max_selected ?? q.maxSelected ?? 0) || 0;
      const layout = explicitLayout || resolveChoiceLayout(q);
      const hasImages = opts.some((o) => !!o.image_url);
      const layoutClass = layout
        ? ` quiz_layout--${layout.replace("_", "-")}`
        : (hasImages ? " has-images" : "");
      const wrap = mk("div", {
        class: `quiz-options-wrapper${layoutClass}`,
        role: "group",
        "aria-label": q.label || q.title || "Choose options"
      });

      opts.forEach((opt) => {
        const active = selectedValues.some((value) => String(value) === String(opt.value));
        const optionImageUrl = resolveAssetUrl(opt.image_url);
        const optionImageAlt = getOptionImageAlt(opt);
        const optionBadge = getOptionBadge(opt);
        const optionTooltip = getOptionTooltip(opt);
        const optionDescription = getOptionDescription(opt);
        const optionPriceImpact = getOptionPriceImpact(cfg, q, opt);
        const isTextFallback = layout === "image_grid" && !optionImageUrl;
        let optionEl;
        let inputEl;
        const toggleOption = (event) => {
          if (event?.type === "click") event.preventDefault();

          const currentValues = Array.isArray(state.answers[q.id]) ? [...state.answers[q.id]] : [];
          const existingIndex = currentValues.findIndex((value) => String(value) === String(opt.value));
          const nextActive = existingIndex < 0;

          if (existingIndex >= 0) {
            currentValues.splice(existingIndex, 1);
          } else {
            for (let i = currentValues.length - 1; i >= 0; i--) {
              const other = choices.get(String(currentValues[i]));
              if (opt.exclusive || other?.exclusive) {
                currentValues.splice(i, 1);
                if (other) setChoiceActive(other.optionEl, other.inputEl, false);
              }
            }
            if (max && currentValues.length >= max) {
              if (inputEl) inputEl.checked = false;
              return;
            }
            currentValues.push(String(opt.value));
          }

          state.answers[q.id] = currentValues;
          setChoiceActive(optionEl, inputEl, nextActive);
          saveState(state, cfg);
          ui?.updateNextDisabled();
          if (cfg?.pricing?.update_on_answer_submit_only !== true) ui?.updatePreview();
        };

        inputEl = mk("input", {
          class: "wh_choice-native-radio",
          type: "checkbox",
          name: `wh_${q.id}`,
          value: opt.value,
          checked: active,
          onChange: toggleOption
        });

        const optionClasses = [
          "quiz-option",
          "choice",
          active ? "is-input-active active" : "",
          optionImageUrl ? "has-image" : "",
          optionBadge ? "has-badge" : "",
          isTextFallback ? "quiz-option--text-fallback" : ""
        ].filter(Boolean).join(" ");

        optionEl = mk("div", {
          class: optionClasses,
          onClick: toggleOption
        }, [
          mk("label", { class: "wh_choice-radio" }, [
            inputEl,
            mk("span", { class: "wh_choice-radio-button", "aria-hidden": "true" }),
            optionBadge ? mk("span", { class: "quiz_option-badge", "aria-hidden": "true" }, [optionBadge]) : null,
            mk("div", { class: "wh_choice-content" }, [
              mk("div", { class: "quiz_option-label" }, [opt.label, optionTooltip ? tooltip(optionTooltip) : null]),
              optionDescription && layout !== "image_grid"
                ? mk("div", { class: "quiz_option-description" }, [optionDescription])
                : null,
              optionPriceImpact ? mk("div", {
                class: `quiz_option-price-impact is-${optionPriceImpact.tone}`
              }, [optionPriceImpact.label]) : null
            ]),
            optionImageUrl ? mk("div", { class: "quiz_option-img-wrapper" }, [
              mk("img", { class: "quiz_option-img", src: optionImageUrl, alt: optionImageAlt, loading: "lazy" })
            ]) : null
          ])
        ]);

        choices.set(String(opt.value), { optionEl, inputEl, exclusive: opt.exclusive });
        wrap.appendChild(optionEl);
      });

      content.appendChild(wrap);
    }

    function renderSlider(q, content, ui) {
      const slider = getSliderConfig(q);
      const allowUnknown = q.allow_unknown === true || q.allowUnknown === true;
      const requireInteraction = q.require_interaction === true || q.requireInteraction === true;
      const unknownValue = q.unknown_value || q.unknownValue || "unknown";
      const unknownLabel = q.unknown_label || q.unknownLabel || "I don't know";
      const storedValue = state.answers[q.id];
      let isUnknown = allowUnknown && String(storedValue) === String(unknownValue);
      let hasNumericAnswer = !isEmpty(storedValue) && !isUnknown;
      let currentValue = normalizeSliderValue(q, hasNumericAnswer ? storedValue : slider.defaultValue);

      if (!requireInteraction && isEmpty(storedValue)) {
        state.answers[q.id] = currentValue;
        hasNumericAnswer = true;
      }

      const valueEl = mk("div", { class: "quiz_slider-value" }, [
        isUnknown ? unknownLabel : hasNumericAnswer ? formatSliderValue(q, currentValue) : `Choose ${String(q.label || "a value").toLowerCase()}`
      ]);
      const helpText = q.help || q.description || "";
      const inputEl = mk("input", {
        class: "quiz_slider-input",
        type: "range",
        min: slider.min,
        max: slider.max,
        step: slider.step,
        value: currentValue,
        disabled: isUnknown,
        "aria-label": q.title || q.id,
        onInput: (e) => {
          const nextValue = normalizeSliderValue(q, e.target.value);
          e.target.value = nextValue;
          currentValue = nextValue;
          hasNumericAnswer = true;
          isUnknown = false;
          state.answers[q.id] = nextValue;
          valueEl.textContent = formatSliderValue(q, nextValue);
          saveState(state, cfg);
          ui?.updateNextDisabled();
          ui?.updatePreview();
        }
      });

      const decreaseBtn = mk("button", {
        class: "quiz_slider-stepper",
        type: "button",
        disabled: isUnknown,
        "aria-label": `Decrease ${q.title || q.id}`,
        onClick: () => {
          const nextValue = normalizeSliderValue(q, currentValue - slider.step);
          currentValue = nextValue;
          hasNumericAnswer = true;
          isUnknown = false;
          state.answers[q.id] = nextValue;
          inputEl.value = nextValue;
          valueEl.textContent = formatSliderValue(q, nextValue);
          saveState(state, cfg);
          ui?.updateNextDisabled();
          ui?.updatePreview();
        }
      }, ["-"]);

      const increaseBtn = mk("button", {
        class: "quiz_slider-stepper",
        type: "button",
        disabled: isUnknown,
        "aria-label": `Increase ${q.title || q.id}`,
        onClick: () => {
          const nextValue = normalizeSliderValue(q, currentValue + slider.step);
          currentValue = nextValue;
          hasNumericAnswer = true;
          isUnknown = false;
          state.answers[q.id] = nextValue;
          inputEl.value = nextValue;
          valueEl.textContent = formatSliderValue(q, nextValue);
          saveState(state, cfg);
          ui?.updateNextDisabled();
          ui?.updatePreview();
        }
      }, ["+"]);

      const unknownInput = allowUnknown ? mk("input", {
        type: "checkbox",
        checked: isUnknown,
        onChange: (e) => {
          isUnknown = e.target.checked;
          inputEl.disabled = isUnknown;
          decreaseBtn.disabled = isUnknown;
          increaseBtn.disabled = isUnknown;

          if (isUnknown) {
            state.answers[q.id] = unknownValue;
            valueEl.textContent = unknownLabel;
          } else if (hasNumericAnswer) {
            state.answers[q.id] = currentValue;
            valueEl.textContent = formatSliderValue(q, currentValue);
          } else {
            delete state.answers[q.id];
            valueEl.textContent = `Choose ${String(q.label || "a value").toLowerCase()}`;
          }

          saveState(state, cfg);
          ui?.updateNextDisabled();
          ui?.updatePreview();
        }
      }) : null;

      content.appendChild(mk("div", { class: "quiz_slider" }, [
        mk("div", { class: "quiz_slider-top" }, [
          mk("div", { class: "quiz_slider-label" }, [q.label || q.title || "Amount"]),
          valueEl
        ]),
        mk("div", { class: "quiz_slider-control" }, [decreaseBtn, inputEl, increaseBtn]),
        mk("div", { class: "quiz_slider-range" }, [
          mk("span", {}, [formatSliderValue(q, slider.min)]),
          mk("span", {}, [formatSliderValue(q, slider.max)])
        ]),
        allowUnknown ? mk("label", { class: "quiz_slider-unknown" }, [
          unknownInput,
          mk("span", {}, [unknownLabel])
        ]) : null,
        helpText ? mk("div", { class: "quiz_slider-help" }, [helpText]) : null
      ]));

      saveState(state, cfg);
      ui?.updateNextDisabled();
      ui?.updatePreview();
    }

    // IMPORTANT: no scheduleRender() on input (keeps Android keyboard open)
    function renderForm(q, content, ui) {
      const formWrap = mk("div", { class: "form-field-wrapper" });
      let hasTrackedFormStart = false;

      (q.fields || []).forEach((f) => {
        const val = state.answers[f.id] || "";
        const inputId = `wh_${hashString(`${estimatorId}:${q.id}:${f.id}`)}`;
        if (f.input_type === "hidden") {
          formWrap.appendChild(mk("input", {
            id: inputId,
            type: "hidden",
            value: val,
            name: f.id
          }));
          return;
        }
        const errorId = `${inputId}_error`;
        const errEl = mk("div", {
          id: errorId,
          class: "fieldErr",
          role: "alert",
          style: "display:none"
        }, [""]);

        const inputEl = mk("input", {
          id: inputId,
          class: "quiz_text-input-field w-input",
          type: f.input_type || "text",
          value: val,
          placeholder: f.placeholder || "",
          autocomplete: f.autocomplete || "",
          required: Boolean(f.required),
          "aria-required": f.required ? "true" : "false",
          "aria-describedby": errorId,
          inputmode: f.inputmode || null,
          min: f.min ?? null,
          max: f.max ?? null,
          step: f.step ?? null,
          onInput: (e) => {
            if (!hasTrackedFormStart) {
              track("estimator_form_start", {
                step_id: q.id,
                field_count: (q.fields || []).length
              });
              hasTrackedFormStart = true;
            }
            state.answers[f.id] = e.target.value;

            if (String(f.id).startsWith("addr_")) invalidatePermit(cfg, state);
            if (f.id === "addr_zip") resetServiceAreaStatus(state);
            saveState(state, cfg);

            const r = validateField(f, state.answers[f.id]);
            if (!r.ok && !isEmpty(state.answers[f.id])) {
              errEl.style.display = "block";
              errEl.textContent = r.msg;
            } else {
              errEl.style.display = "none";
              errEl.textContent = "";
            }

            if (ui?.updateNextDisabled) ui.updateNextDisabled();
            if (ui?.updatePreview) ui.updatePreview();
          }
        });

        formWrap.appendChild(mk("label", { class: "quiz_text-field", for: inputId }, [f.label || f.id, f.help ? tooltip(f.help) : null]));
        formWrap.appendChild(inputEl);
        if (f.help_text || f.helpText) {
          formWrap.appendChild(mk("div", { class: "quiz_field-help" }, [f.help_text || f.helpText]));
        }
        formWrap.appendChild(errEl);
      });

      content.appendChild(formWrap);
    }

    function renderSubmissionSuccess(q, content) {
      const phoneHref = q.success_phone_href || q.successPhoneHref || "tel:+14692069515";
      const phoneLabel = q.success_phone_label || q.successPhoneLabel || "Need help now? Call (469) 206-9515";

      content.appendChild(mk("div", { class: "quiz_submission-success", role: "status" }, [
        mk("div", { class: "quiz_submission-success-icon", "aria-hidden": "true" }),
        mk("div", { class: "quiz_submission-success-title" }, [
          q.success_title || q.successTitle || "Request received"
        ]),
        mk("div", { class: "quiz_submission-success-message" }, [
          q.success_message || q.successMessage || "We'll call within one business day to review your request."
        ]),
        mk("div", { class: "quiz_submission-success-next" }, [
          q.success_next_step || q.successNextStep || "Next: keep your quote and any camera footage handy."
        ]),
        mk("a", {
          class: "quiz_submission-success-phone",
          href: phoneHref,
          onClick: () => track("estimator_phone_click", { source: "submission_success" })
        }, [phoneLabel])
      ]));
    }

    function renderQuestionGroup(q, content, ui) {
      const layout = q.layout === "rows" ? "rows" : "grid";
      const controlClass = q.control === "segmented" ? " is-segmented" : "";
      const group = mk("div", { class: `quiz_question-group is-${layout}${controlClass}` });

      (q.items || []).forEach((item) => {
        const itemWrap = mk("div", { class: "quiz_group-item" });
        const heading = mk("div", { class: "quiz_group-label" }, [
          item.label || item.title || item.id,
          item.help ? tooltip(item.help) : null
        ]);
        itemWrap.appendChild(heading);

        if (item.subtitle || item.description) {
          itemWrap.appendChild(mk("div", { class: "quiz_group-subtitle" }, [item.subtitle || item.description]));
        }

        if (item.type === "single_select" || item.type === "multi_select") {
          const itemLayout = resolveChoiceLayout(q, item);
          if (itemLayout === "select" && item.type === "single_select") {
            renderSelectDropdown(item, itemWrap, ui);
            group.appendChild(itemWrap);
            return;
          }

          if (itemLayout === "image_grid" || itemLayout === "stacked" || item.type === "multi_select") {
            itemWrap.classList.add("quiz_group-item--full");
            if (item.type === "multi_select") renderMultiSelect(item, itemWrap, ui, itemLayout || "stacked");
            else renderSingleSelect(item, itemWrap, ui, itemLayout);
            group.appendChild(itemWrap);
            return;
          }

          if (itemLayout === "segmented") itemWrap.classList.add("is-segmented");

          const optionsWrap = mk("div", {
            class: "quiz_group-options",
            role: "radiogroup",
            "aria-label": item.label || item.title || item.id
          });

          (item.options || []).forEach((option) => {
            const active = String(state.answers[item.id]) === String(option.value);
            let optionButton;
            const selectOption = () => {
              state.answers[item.id] = String(option.value);
              optionsWrap.querySelectorAll(".quiz_group-option").forEach((button) => {
                button.classList.remove("is-selected");
                button.setAttribute("aria-checked", "false");
              });
              optionButton.classList.add("is-selected");
              optionButton.setAttribute("aria-checked", "true");
              saveState(state, cfg);
              ui?.updateNextDisabled();
              if (cfg?.pricing?.update_on_answer_submit_only !== true) ui?.updatePreview();
            };

            optionButton = mk("button", {
              class: `quiz_group-option${active ? " is-selected" : ""}`,
              type: "button",
              role: "radio",
              "aria-checked": active ? "true" : "false",
              onClick: selectOption
            }, [
              mk("span", { class: "quiz_group-option-dot", "aria-hidden": "true" }),
              mk("span", { class: "quiz_group-option-label" }, [option.label || option.value]),
              getOptionTooltip(option) ? tooltip(getOptionTooltip(option)) : null
            ]);

            optionsWrap.appendChild(optionButton);
          });

          itemWrap.appendChild(optionsWrap);
        } else {
          const fieldType = item.input_type || item.type || "text";
          const inputEl = mk("input", {
            class: "quiz_text-input-field w-input",
            type: fieldType === "phone" ? "tel" : fieldType,
            value: state.answers[item.id] || "",
            placeholder: item.placeholder || "",
            autocomplete: item.autocomplete || "",
            inputmode: item.inputmode || null,
            min: item.min ?? null,
            max: item.max ?? null,
            step: item.step ?? null
          });
          const errEl = mk("div", { class: "fieldErr", style: "display:none" }, [""]);
          const field = { ...item, input_type: fieldType, required: item.required !== false };

          inputEl.addEventListener("input", (event) => {
            state.answers[item.id] = event.target.value;
            saveState(state, cfg);
            const result = validateField(field, state.answers[item.id]);
            errEl.style.display = result.ok || isEmpty(state.answers[item.id]) ? "none" : "block";
            errEl.textContent = result.ok ? "" : result.msg;
            ui?.updateNextDisabled();
            if (cfg?.pricing?.update_on_answer_submit_only !== true) ui?.updatePreview();
          });

          itemWrap.appendChild(inputEl);
          itemWrap.appendChild(errEl);
        }

        group.appendChild(itemWrap);
      });

      content.appendChild(group);
    }

    function renderQuestionImage(q) {
      const imageUrl = resolveAssetUrl(q?.image_url);
      if (!imageUrl) return null;

      return mk("div", { class: "quiz_question-image-wrapper" }, [
        mk("img", {
          class: "quiz_question-image",
          src: imageUrl,
          alt: safeStr(q.image_alt || q.imageAlt || ""),
          loading: "lazy"
        })
      ]);
    }

    function hasCover(cfg) {
      return Boolean(cfg?.cover && (cfg.cover.title || cfg.cover.image_url || cfg.cover.description || cfg.cover.subtitle));
    }

    function shouldShowCover() {
      return hasCover(cfg) && !state.meta.cover_seen && !hasQuizProgress(cfg, state);
    }

    function formatMultilineText(text, className) {
      if (!text) return null;

      return mk("div", { class: className }, String(text).split(/\n{2,}/).map((paragraph) => (
        mk("p", {}, [paragraph.replace(/\s*\n\s*/g, " ").trim()])
      )));
    }

    function renderCover() {
      saveState(state, cfg);
      destroyTooltips(mount);
      mount.innerHTML = "";

      const cover = cfg.cover || {};
      const imageUrl = resolveAssetUrl(cover.image_url || cover.imageUrl);
      const imageAlt = cover.image_alt || cover.imageAlt || cover.title || cfg.quizName || "Quiz cover image";
      const buttonLabel = cover.button_label || cover.buttonLabel || "Start Quiz";

      const startBtn = mk("button", {
        class: "quiz_next-button quiz_cover-button",
        type: "button",
        onClick: () => {
          track("estimator_start", { source: "cover" });
          state.meta.cover_seen = true;
          saveState(state, cfg);
          lastRenderedStepId = null;
          scheduleRender();
        }
      }, [buttonLabel]);

      const coverContent = mk("div", { class: "quiz_cover-content" }, [
        imageUrl ? mk("div", { class: "quiz_cover-image-wrapper" }, [
          mk("img", { class: "quiz_cover-image", src: imageUrl, alt: imageAlt, loading: "eager" })
        ]) : null,
        mk("div", { class: "quiz_cover-copy" }, [
          cover.title ? mk("div", { class: "quiz_cover-title" }, [cover.title]) : null,
          cover.subtitle ? mk("div", { class: "quiz_cover-subtitle" }, [cover.subtitle]) : null,
          formatMultilineText(cover.description, "quiz_cover-description"),
          mk("div", { class: "quiz_cover-actions" }, [startBtn])
        ])
      ]);

      const container = mk("div", { class: "quiz_form-component quiz_cover-card" }, [
        mk("div", { class: "quiz_main-content quiz_cover-main" }, [coverContent])
      ]);

      mount.appendChild(container);
      if (lastTrackedStepId !== "__cover") {
        track("estimator_cover_view");
        lastTrackedStepId = "__cover";
      }
      lastRenderedStepId = "__cover";
    }

    function getQuoteReviewConfig() {
      return cfg.quote_review || cfg.quoteReview || null;
    }

    function formatQuoteReviewText(text, tokens) {
      if (!text) return "";

      return String(text).replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_match, key) => (
        tokens[key] === undefined || tokens[key] === null ? "" : String(tokens[key])
      ));
    }

    function getQuoteReviewData() {
      const review = getQuoteReviewConfig();
      if (!review) return null;

      const answerIds = review.answer_ids || review.answerIds || {};
      const scopeId = answerIds.scope || "quoted_scope";
      const scopeValue = state.answers[scopeId];
      const measurement = (review.measurement_by_scope || review.measurementByScope || {})[scopeValue] || {};
      const footageId = measurement.answer_id || measurement.answerId || answerIds.footage || "affected_length";
      const quoteId = answerIds.quote || cfg?.pricing?.quote_answer_id || "quoted_price";
      const cameraId = answerIds.camera || "camera_evidence";
      const findingId = answerIds.finding || "camera_finding";
      const locationId = answerIds.location || "damage_location";
      const footageValue = state.answers[footageId];
      const quote = parseCurrencyAmount(state.answers[quoteId]);
      const cameraValue = state.answers[cameraId];
      const findingValue = state.answers[findingId];
      const locationValue = state.answers[locationId];
      const scopeOption = getOption(getQuestion(qmap, scopeId), scopeValue);
      const cameraOption = getOption(getQuestion(qmap, cameraId), cameraValue);
      const findingOption = getOption(getQuestion(qmap, findingId), findingValue);
      const locationOption = getOption(getQuestion(qmap, locationId), locationValue);
      const unknownFootageValue = review.unknown_footage_value || review.unknownFootageValue || "unknown";
      const footageUnknown = isEmpty(footageValue) || String(footageValue) === String(unknownFootageValue);
      const footage = footageUnknown ? null : Number(footageValue);
      const scopeModels = review.scope_models || review.scopeModels || {};
      const fallbackModel = review.fallback_model || review.fallbackModel || {};
      const model = scopeModels[scopeValue] || fallbackModel;
      const locationAdjustments = review.location_adjustments || review.locationAdjustments || {};
      const locationAdjustment = locationAdjustments[locationValue] || {};
      const roundTo = Number(review.round_to ?? review.roundTo ?? 100) || 100;

      let low;
      let high;
      if (footageUnknown) {
        low = Number(model.unknown_low ?? model.unknownLow ?? model.low ?? 0) || 0;
        high = Number(model.unknown_high ?? model.unknownHigh ?? model.high ?? 0) || 0;
      } else {
        low = (Number(model.base_low ?? model.baseLow ?? 0) || 0)
          + (footage * (Number(model.low_per_unit ?? model.lowPerUnit ?? model.low_per_foot ?? model.lowPerFoot ?? 0) || 0));
        high = (Number(model.base_high ?? model.baseHigh ?? 0) || 0)
          + (footage * (Number(model.high_per_unit ?? model.highPerUnit ?? model.high_per_foot ?? model.highPerFoot ?? 0) || 0));
      }

      low += Number(locationAdjustment.low ?? 0) || 0;
      high += Number(locationAdjustment.high ?? 0) || 0;
      low = roundPrice(low, roundTo);
      high = roundPrice(high, roundTo);
      if (high < low) [low, high] = [high, low];

      const priceStatusId = quote < low ? "below" : quote > high ? "above" : "within";
      const priceStatuses = review.price_statuses || review.priceStatuses || {};
      const priceStatus = priceStatuses[priceStatusId] || {
        id: priceStatusId,
        title: priceStatusId === "within" ? "Your quote is within the typical range" : `Your quote is ${priceStatusId} the typical range`,
        message: "Use this comparison as a starting point and verify what the quote includes."
      };
      const diagnostic = findingOption?.review?.diagnostic || cameraOption?.review?.diagnostic || review.default_diagnostic || review.defaultDiagnostic || {
        status: "incomplete",
        title: "The diagnosis needs more information",
        message: "Ask the contractor to explain the evidence supporting the proposed work."
      };
      const scopePhrase = scopeOption?.review_phrase || scopeOption?.reviewPhrase || scopeOption?.label || "the proposed sewer work";
      const locationPhrase = locationOption?.review_phrase || locationOption?.reviewPhrase || locationOption?.label || "at an unspecified location";
      const measurementUnit = measurement.unit || "ft";
      const footagePhrase = footageUnknown
        ? (measurement.unknown_phrase || "an unspecified amount of pipe")
        : measurement.phrase
          ? formatQuoteReviewText(measurement.phrase, { footage: money(footage) })
          : `approximately ${money(footage)} feet of pipe`;
      const tokens = {
        quote: `$${money(quote)}`,
        quote_amount: money(quote),
        low: `$${money(low)}`,
        high: `$${money(high)}`,
        footage: footageUnknown ? "unknown" : money(footage),
        footage_phrase: footagePhrase,
        scope: scopeOption?.label || "Not sure",
        scope_phrase: scopePhrase,
        location: locationOption?.label || "Not sure",
        location_phrase: locationPhrase
      };
      const headlineMap = review.headlines || {};
      let headline = headlineMap[`${priceStatusId}_${diagnostic.status}`]
        || headlineMap[priceStatusId]
        || review.default_headline
        || review.defaultHeadline
        || "Your Quote Review";
      const questionSources = [cameraOption, scopeOption, findingOption, locationOption];
      const questions = uniqueValues([
        ...questionSources.flatMap((option) => option?.review_questions || option?.reviewQuestions || []),
        ...(review.default_questions || review.defaultQuestions || [])
      ]).map((question) => formatQuoteReviewText(question, tokens)).slice(0, 3);
      const rangeWidth = Math.max(high - low, 1);
      const tooLowRatio = Number(review.too_low_ratio ?? review.tooLowRatio ?? 0.75) || 0.75;
      const tooLowThreshold = low * tooLowRatio;
      const chartMin = Math.max(0, low * 0.5);
      const chartMax = Math.max(high * 1.35, high + (rangeWidth * 0.6));
      const chartWidth = Math.max(chartMax - chartMin, 1);
      const chartPosition = (value) => Math.max(0, Math.min(100, ((value - chartMin) / chartWidth) * 100));
      const goodDealEnd = chartPosition(low);
      const typicalEnd = chartPosition(high);
      const quotePosition = Math.max(1, Math.min(99, chartPosition(quote)));
      const comparisonStatusId = quote < tooLowThreshold
        ? "too-low"
        : quote < low
          ? "below"
          : quote <= high
            ? "typical"
            : "high";
      const comparisonLabels = {
        "too-low": "Unusually low",
        below: "Below the typical range",
        typical: "Within the typical range",
        high: "Above the typical range"
      };
      const hasQuote = quote > 0;
      const comparisonAvailable = hasQuote
        && !(review.no_comparison_scopes || []).includes(scopeValue)
        && !(review.require_measurement_for_comparison === true && footageUnknown)
        && !(Number.isFinite(Number(measurement.max_comparable)) && footage > Number(measurement.max_comparable));
      if (!comparisonAvailable) headline = headlineMap.unavailable || headline;
      const quoteCount = Number(review.comparison_quote_count ?? review.comparisonQuoteCount ?? 0) || 0;
      const methodology = (review.comparison_notes_by_scope || {})[scopeValue]
        || review.comparison_note || review.comparisonNote || (
        quoteCount
          ? `Typical range based on a comparison of ${money(quoteCount)} sewer replacement quotes in the DFW metro area.`
          : "Typical range based on a comparison of sewer replacement quotes in the DFW metro area."
      );
      const formattedDiagnostic = {
        ...diagnostic,
        title: formatQuoteReviewText(diagnostic.title, tokens),
        message: formatQuoteReviewText(diagnostic.message, tokens)
      };
      const flags = { green: [], red: [] };

      const flagQuestions = (cfg.questions || []).flatMap((question) => (
        question.type === "question_group" ? (question.items || []) : [question]
      ));

      for (const question of flagQuestions) {
        const answer = state.answers[question.id];
        const values = question.type === "multi_select"
          ? (Array.isArray(answer) ? answer : [])
          : [answer];

        for (const value of values) {
          const option = getOption(question, value);
          const optionFlags = option?.flags || option?.review?.flags || [];
          for (const flag of optionFlags) {
            const tone = flag?.tone;
            const label = formatQuoteReviewText(flag?.label, tokens);
            if (!label || !["green", "red"].includes(tone)) continue;
            if (!flags[tone].includes(label)) flags[tone].push(label);
          }
        }
      }

      const flagContext = {
        ...state.answers,
        price_status: comparisonAvailable ? comparisonStatusId : "unavailable"
      };

      for (const rule of review.flag_rules || review.flagRules || []) {
        const matches = Object.entries(rule?.when || {}).every(([answerId, expected]) => {
          const actual = flagContext[answerId];
          return Array.isArray(expected)
            ? expected.map(String).includes(String(actual))
            : String(actual) === String(expected);
        });
        const tone = rule?.tone;
        const label = formatQuoteReviewText(rule?.label, tokens);
        if (!matches || !label || !["green", "red"].includes(tone)) continue;
        if (!flags[tone].includes(label)) flags[tone].push(label);
      }

      return {
        review,
        headline: formatQuoteReviewText(headline, tokens),
        summary: formatQuoteReviewText(review.summary_template || review.summaryTemplate || "", tokens),
        facts: [
          { label: "Proposed work", value: scopeOption?.label || "Not sure" },
          { label: measurement.fact_label || "Quoted footage", value: footageUnknown ? "Not listed" : `${money(footage)} ${measurementUnit}` },
          { label: "Pipe location", value: locationOption?.label || "Not sure" }
        ],
        comparisonAvailable,
        low,
        high,
        quote,
        quotePosition,
        quoteMarkerAlign: quotePosition < 12 ? "is-start" : quotePosition > 88 ? "is-end" : "is-center",
        comparisonStatusId,
        comparisonStatusLabel: comparisonAvailable ? comparisonLabels[comparisonStatusId] : (review.no_comparison_label || "Need repair scope"),
        methodology: comparisonAvailable ? methodology : (review.no_comparison_note || methodology),
        typicalRangeLabel: measurement.range_label
          ? formatQuoteReviewText(footageUnknown ? (measurement.unknown_range_label || measurement.range_label) : measurement.range_label, tokens)
          : footageUnknown
            ? "Typical range for the described pipe replacement"
            : `Typical range for ${money(footage)} feet of pipe replacement`,
        zoneWidths: {
          low: goodDealEnd,
          typical: Math.max(0, typicalEnd - goodDealEnd),
          high: Math.max(0, 100 - typicalEnd)
        },
        boundaryPositions: {
          low: goodDealEnd,
          high: typicalEnd
        },
        priceStatusId: comparisonAvailable ? priceStatusId : "unavailable",
        priceStatus: {
          ...priceStatus,
          title: formatQuoteReviewText(priceStatus.title, tokens),
          message: formatQuoteReviewText(priceStatus.message, tokens)
        },
        diagnostic: formattedDiagnostic,
        flags,
        questions
      };
    }

    function resultReasons(resultId) {
      return cfg.result_reasons ? getResultReasons(cfg, resultId, answersOnPath(cfg, state)) : [];
    }

    function renderReasons(q) {
      const reasons = resultReasons(q.id);
      if (!reasons.length) return null;
      return mk("section", { class: "quiz_result-reasons" }, [
        mk("h3", {}, [cfg.result_reasons.title || "Why we recommend this"]),
        mk("ul", {}, reasons.map(text => mk("li", { class: "quiz_result-reason" }, [text])))
      ]);
    }

    function renderQuoteReviewResult(q, content) {
      const data = getQuoteReviewData();
      if (!data) return;

      const flagGroup = (label, flags, tone) => mk("div", { class: `quiz_quote-review-flag-group is-${tone}` }, [
        mk("div", { class: "quiz_quote-review-flag-title" }, [label]),
        flags.length
          ? mk("div", { class: "quiz_quote-review-flag-list" }, flags.map((flag) => (
            mk("div", { class: `quiz_quote-review-flag is-${tone}` }, [flag])
          )))
          : mk("div", { class: "quiz_quote-review-flag-empty" }, [
            tone === "red"
              ? "No obvious red flags identified from these answers."
              : "No supporting green flags identified yet."
          ])
      ]);

      const callHref = data.review.call_href || data.review.callHref || "tel:+14692069515";
      const callLabel = data.review.call_label || data.review.callLabel || "Get a Free Second Opinion";
      const callPhone = data.review.call_phone || data.review.callPhone || "(469) 206-9515";
      const hasFollowupStep = Boolean(getEffectiveNextId(q));
      let followupButton = null;

      if (hasFollowupStep) {
        followupButton = mk("button", {
          class: "quiz_quote-review-call",
          type: "button",
          onClick: async () => {
            track("estimator_cta_click", {
              source: "quote_review_result",
              action: "open_contact_form",
              result_id: q.id
            });
            followupButton.disabled = true;
            try {
              await handleNext(q);
            } catch (error) {
              console.error(error);
              followupButton.disabled = false;
              alert(error?.message || "We couldn't open the form. Please try again.");
            }
          }
        }, [getEffectiveNextLabel(q, "Get a Free Second Opinion")]);
      }

      const ctaImageUrl = resolveAssetUrl(q.image_url);
      const cta = mk("section", { class: "quiz_quote-review-cta" }, [
        ctaImageUrl ? mk("div", { class: "quiz_quote-review-cta-image" }, [
          mk("img", {
            src: ctaImageUrl,
            alt: q.image_alt || q.imageAlt || "A plumber reviewing sewer camera findings with a homeowner",
            loading: "lazy"
          })
        ]) : null,
        mk("div", { class: "quiz_quote-review-cta-body" }, [
          mk("div", { class: "quiz_quote-review-cta-title" }, [callLabel]),
          mk("div", { class: "quiz_quote-review-cta-copy" }, [
            data.review.call_message || data.review.callMessage || "We'll call within one business day to review your quote."
          ]),
          followupButton,
          mk("a", {
            class: hasFollowupStep ? "quiz_quote-review-phone-link" : "quiz_quote-review-call",
            href: callHref,
            onClick: () => track("estimator_phone_click", { source: "quote_review_result" })
          }, [hasFollowupStep ? `Prefer to talk now? Call ${callPhone}` : `Call ${callPhone}`])
        ])
      ]);

      content.appendChild(mk("div", { class: "quiz_quote-review" }, [
        mk("section", { class: `quiz_quote-review-section quiz_quote-review-price is-${data.priceStatusId}` }, [
          mk("div", { class: "quiz_quote-review-quote-primary" }, [
            mk("div", { class: "quiz_quote-review-kicker" }, ["Your quote"]),
            mk("div", { class: "quiz_quote-review-quote-value" }, data.quote > 0 ? [
              `$${money(data.quote)}`,
              mk("sup", {}, ["*"])
            ] : ["Not provided"]),
            mk("div", { class: `quiz_quote-review-price-assessment is-${data.comparisonAvailable ? data.comparisonStatusId : "unavailable"}` }, [data.comparisonStatusLabel])
          ]),
          data.comparisonAvailable ? mk("div", { class: "quiz_quote-review-typical" }, [
            mk("div", { class: "quiz_quote-review-typical-label" }, [data.typicalRangeLabel]),
            mk("div", { class: "quiz_quote-review-typical-value" }, [`$${money(data.low)}-$${money(data.high)}`])
          ]) : null,
          data.comparisonAvailable ? mk("div", { class: "quiz_quote-review-range", "aria-label": `Your quote is $${money(data.quote)}. Typical range is $${money(data.low)} to $${money(data.high)}.` }, [
            mk("div", { class: "quiz_quote-review-range-track" }, [
              mk("div", { class: "quiz_quote-review-zone is-low", style: `width:${data.zoneWidths.low}%` }),
              mk("div", { class: "quiz_quote-review-zone is-typical", style: `width:${data.zoneWidths.typical}%` }),
              mk("div", { class: "quiz_quote-review-zone is-high", style: `width:${data.zoneWidths.high}%` }),
              mk("div", { class: "quiz_quote-review-boundary is-low", style: `left:${data.boundaryPositions.low}%` }, [
                mk("span", {}, [`$${money(data.low)}`])
              ]),
              mk("div", { class: "quiz_quote-review-boundary is-high", style: `left:${data.boundaryPositions.high}%` }, [
                mk("span", {}, [`$${money(data.high)}`])
              ]),
              mk("div", { class: `quiz_quote-review-range-marker ${data.quoteMarkerAlign}`, style: `left:${data.quotePosition}%` }, [
                mk("div", { class: "quiz_quote-review-marker-callout" }, [
                  mk("span", {}, ["Your quote"]),
                  mk("strong", {}, [`$${money(data.quote)}`])
                ])
              ])
            ])
          ]) : null,
          mk("div", { class: "quiz_quote-review-methodology" }, [`* ${data.methodology}`])
        ]),
        mk("div", { class: "quiz_quote-review-headline" }, [data.headline]),
        cta,
        renderReasons(q),
        mk("div", { class: "quiz_quote-review-facts" }, data.facts.map((fact) => mk("div", { class: "quiz_quote-review-fact" }, [
          mk("div", { class: "quiz_quote-review-fact-label" }, [fact.label]),
          mk("div", { class: "quiz_quote-review-fact-value" }, [fact.value])
        ]))),
        mk("section", { class: "quiz_quote-review-flags" }, [
          flagGroup("Red flags", data.flags.red, "red"),
          flagGroup("Green flags", data.flags.green, "green")
        ]),
        data.questions.length ? mk("section", { class: "quiz_quote-review-section quiz_quote-review-questions" }, [
          mk("div", { class: "quiz_quote-review-kicker" }, ["Before you approve it"]),
          mk("div", { class: "quiz_quote-review-section-title" }, [
            data.questions.length === 1 ? "Ask this question" : `Ask these ${data.questions.length} questions`
          ]),
          mk("ol", {}, data.questions.map((question) => mk("li", {}, [question])))
        ]) : null
      ]));
    }

    function renderResult(q, content, pricing) {
      if ((q.result_type || q.resultType) === "quote_review" && getQuoteReviewConfig()) {
        renderQuoteReviewResult(q, content);
        return;
      }

      const answers = decisionAnswers();
      const outcome = getWinningResultOutcome(cfg, answers);
      const scores = outcome.scores;
      const isScoredTieResult = state.meta.selected_result_source === "highest_score" && outcome.isTie && outcome.winnerId === q.id;
      const showScores = q.show_scores === true || q.showScores === true;
      const availability = getResultAvailabilityBlock(q);
      const quoteFieldId = cfg?.pricing?.quote_answer_id || cfg?.pricing?.quoteAnswerId;
      const quoteAmount = quoteFieldId ? parseCurrencyAmount(state.answers[quoteFieldId]) : 0;
      const quoteComparison = features.pricing ? getQuoteComparison(cfg, state, pricing) : null;
      const message = isScoredTieResult && outcome.tieBreakerReason
        ? outcome.tieBreakerReason
        : getResultMessage(q, answers) || q.subtitle || "";
      const availabilityMessage = availability?.message || "";
      const availabilityAdvice = availability?.advice || "";

      content.appendChild(mk("div", { class: "quiz_result-content" }, [
        message ? mk("div", { class: "quiz_result-message" }, [formatResultText(message, q)]) : null,
        features.pricing && pricing?.low && pricing?.high ? mk("div", { class: "quiz_result-pricing" }, [
          mk("div", { class: "quiz_result-price-block" }, [
            mk("div", { class: "quiz_result-price-label" }, ["Mother's expected range"]),
            mk("div", { class: "quiz_result-price-value" }, [`$${money(pricing.low)}-$${money(pricing.high)}`])
          ]),
          quoteAmount ? mk("div", { class: "quiz_result-price-block" }, [
            mk("div", { class: "quiz_result-price-label" }, ["Your existing quote"]),
            mk("div", { class: "quiz_result-quote-value" }, [`$${money(quoteAmount)}`])
          ]) : null,
          quoteComparison ? mk("div", { class: `quiz_quote-comparison is-${quoteComparison.status}` }, [
            mk("div", { class: "quiz_quote-comparison-title" }, [quoteComparison.title]),
            mk("div", { class: "quiz_quote-comparison-message" }, [quoteComparison.message])
          ]) : null
        ]) : null,
        renderReasons(q),
        q.html ? mk("div", { class: "contentBlock", html: q.html }) : null,
        availabilityMessage || availabilityAdvice ? mk("div", { class: "quiz_result-availability note" }, [
          availabilityMessage ? mk("div", { class: "quiz_result-availability-message" }, [formatResultText(availabilityMessage, q)]) : null,
          availabilityAdvice ? mk("div", { class: "quiz_result-availability-advice" }, [formatResultText(availabilityAdvice, q)]) : null
        ]) : null,
        showScores ? mk("div", { class: "note quiz_result-scores" }, [
          (cfg.results || []).map((result) => `${result.title || result.id}: ${Number(scores[result.id]) || 0}`).join("\n")
        ]) : null
      ]));
    }

    function renderSummary(q, content, pr) {
      const preview = features.pricing && pr ? computePreviewLabel(pr) : null;
      const readableAnswers = buildReadableAnswers(cfg, qmap, state.answers)
        .filter((item) => !INTERNAL_ANSWER_IDS.has(item.questionId));
      const addressParts = [
        state.answers.addr_street,
        state.answers.addr_unit,
        [state.answers.addr_city, state.answers.addr_state, state.answers.addr_zip].filter(Boolean).join(", ")
      ].filter(Boolean);
      const contactParts = [
        state.answers.contact_name,
        state.answers.contact_phone,
        state.answers.contact_email
      ].filter(Boolean);
      const permitRows = features.permitLookup ? [
        ["Municipality", state.answers.municipality_city || "Not found"],
        ["Permit fee", state.answers.permit_fee_usd ? `$${money(state.answers.permit_fee_usd)}` : "Not found"],
        ["Expansion tank", state.answers.expansion_tank_required === true ? "Required" : state.answers.expansion_tank_required === false ? "Not flagged" : "Not checked"]
      ] : [];

      const section = (title, children) => mk("div", { class: "quiz_review-section" }, [
        mk("div", { class: "quiz_review-section-title" }, [title]),
        ...children
      ]);

      const rows = (items) => mk("div", { class: "quiz_review-rows" }, items.map(([label, value]) => (
        mk("div", { class: "quiz_review-row" }, [
          mk("div", { class: "quiz_review-label" }, [label]),
          mk("div", { class: "quiz_review-value" }, [value || "-"])
        ])
      )));

      content.appendChild(mk("div", { class: "quiz_review" }, [
        features.pricing && preview ? section("Estimate", [
          mk("div", { class: "quiz_review-total" }, [preview.value]),
          mk("div", { class: "quiz_review-muted" }, [preview.sub])
        ]) : null,
        renderReasons(q),
        addressParts.length ? section("Service Address", [
          mk("div", { class: "quiz_review-text" }, addressParts.map((part) => mk("div", {}, [part])))
        ]) : null,
        contactParts.length ? section("Contact", [
          mk("div", { class: "quiz_review-text" }, contactParts.map((part) => mk("div", {}, [part])))
        ]) : null,
        permitRows.length ? section("Permit & Code Check", [rows(permitRows)]) : null,
        readableAnswers.length ? section("Selections", [
          rows(readableAnswers.map((item) => [item.question, item.answer]))
        ]) : null,
        q.note ? mk("div", { class: "note" }, [q.note]) : null
      ]));
    }


    function renderLoadingStep(q, submittedId) {
      destroyTooltips(mount);
      mount.innerHTML = "";

      const duration = Number(q.duration_ms || 1600);
      const start = Date.now();
      const fillId = `loadfill_${q.id}`;

      const progressState = submittedId
        ? { ...state, currentId: q.id, history: [...state.history, submittedId] }
        : state;
      const progress = calculateProgress(qmap, cfg, progressState);

      const card = mk("div", { class: "quiz_form-component" }, [
        mk("div", { class: "quiz_main-content" }, [
          renderProgress(progress, lastRenderedProgressPercent),
          mk("div", { class: "quiz_changable-content" }, [
            mk("div", { class: "loading" }, [
              mk("div", { class: "loadingInner" }, [
                mk("div", { class: "spinner" }),
                mk("div", { class: "loadingTitle" }, [q.title || "Checking..."]),
                q.subtitle ? mk("div", { class: "loadingSub" }, [q.subtitle]) : null,
                mk("div", { class: "loadBar" }, [mk("div", { id: fillId, class: "loadFill", style: "width:0%" })])
              ])
            ])
          ])
        ])
      ]);

      mount.appendChild(card);
      animateProgressBar(progress);

      const tick = () => {
        const el = document.getElementById(fillId);
        if (!el) return;
        const t = Math.min(1, (Date.now() - start) / duration);
        const eased = 1 - Math.pow(1 - t, 2);
        el.style.width = `${Math.min(92, Math.round(eased * 100))}%`;
        if (t < 1) requestAnimationFrame(tick);
      };
      requestAnimationFrame(tick);

      return { start, duration, fillId };
    }

    async function handleNext(q) {
      const current = q;

      if (current.type === "submit") {
        return await submitPayload();
      }

      if (!isQuestionComplete(current, state.answers)) return;

      if (current.submit_on_next === true) {
        return await submitPayload();
      }

      const completedProgress = calculateProgress(qmap, cfg, state);
      trackAnswerChoices(current);
      track("estimator_step_complete", {
        step_id: current.id,
        step_type: current.type,
        step_number: completedProgress.currentStep,
        step_total: completedProgress.total,
        progress_percent: Math.round((completedProgress.currentStep / completedProgress.total) * 100)
      });

      if (current.lead_checkpoint_on_next === true || current.leadCheckpointOnNext === true) {
        const serviceAreaStatus = getStoredServiceAreaStatus(state)
          || getServiceAreaStatus(cfg, state.answers, features, SERVICE_AREA_CACHE);
        void sendLeadCheckpoint(
          current.lead_checkpoint_stage || current.leadCheckpointStage || "partial",
          serviceAreaStatus
        );
      }

      if (current.id === cfg.address_gate_id) {
        state.meta.address_submitted_sig = computeAddressSig(cfg, state.answers);
      }

      const answers = decisionAnswers();
      let nextId = current.type === "single_select" || current.type === "multi_select"
        ? getChoiceNext(current, answers)
        : getEffectiveNextId(current);

      // Revisit a scored gate with fresh answers, but preserve explicitly routed results.
      const shouldScoreResult = current.result_strategy === "highest_score" || current.resultStrategy === "highest_score"
        || (nextId === "$winning_result" && state.meta.selected_result_source === "highest_score");

      if (shouldScoreResult) {
        state.meta.selected_result_id = getWinningResultId(cfg, answers);
        state.meta.selected_result_source = "highest_score";
      }

      const isResultGate = current.result_gate === true || current.resultGate === true || current.reveals_result === true || current.revealsResult === true;

      if (isResultGate) {
        await updateServiceAreaStatus();
      }

      const revealsWinningResult = nextId === "$winning_result" || nextId === "$selected_result";
      if (revealsWinningResult) {
        if (!state.meta.selected_result_id) {
          state.meta.selected_result_id = getWinningResultId(cfg, answers);
          state.meta.selected_result_source = "highest_score";
        }
        nextId = state.meta.selected_result_id;
      }

      if (getResultById(cfg, nextId) && !revealsWinningResult && !shouldScoreResult) {
        state.meta.selected_result_id = nextId;
        state.meta.selected_result_source = "direct";
      }

      if (isResultGate) {
        const serviceAreaStatus = getStoredServiceAreaStatus(state) || state.meta.service_area_status;
        await sendLeadCheckpoint("result_gate", serviceAreaStatus);
      }

      if (!nextId) return;

      const nextQ = getQuestion(qmap, nextId);
      if (nextQ?.type === "loading_lookup" && !features.permitLookup) {
        const afterId = nextQ.next || null;
        if (afterId) {
          state.history.push(state.currentId);
          state.currentId = afterId;
        }
        saveState(state, cfg);
        scheduleRender();
        return;
      }

      if (nextQ?.type === "loading_lookup") {
        const tracker = renderLoadingStep(nextQ, state.currentId);

        try {
          await runPermitLookup(cfg, state, nextQ);
        } catch (e) {
          console.warn("Lookup failed:", e);
          state.meta.permit_done = false;
          state.meta.permit_sig = null;
          state.answers.municipality_found = false;
        }

        const fill = document.getElementById(tracker.fillId);
        if (fill) fill.style.width = "100%";

        const elapsed = Date.now() - tracker.start;
        const remaining = Math.max(0, tracker.duration - elapsed);

        setTimeout(() => {
          const afterId = nextQ.next || null;
          if (afterId) {
            state.history.push(state.currentId);
            state.currentId = afterId;
          }
          saveState(state, cfg);
          scheduleRender();
        }, remaining + 200);

        return;
      }

      state.history.push(state.currentId);
      state.currentId = nextId;

      saveState(state, cfg);
      scheduleRender();
    }

    function handleBack() {
      if (!state.history.length) return;
      track("estimator_back", { from_step_id: state.currentId });
      state.currentId = state.history.pop();
      saveState(state, cfg);
      scheduleRender();
    }

    function handleStartOver() {
      const confirmed = window.confirm("Start this quiz over? Your answers will be cleared.");
      if (!confirmed) return;

      track("estimator_restart", { from_step_id: state.currentId });
      resetEstimatorState(cfg, state);
      saveState(state, cfg);
      scheduleRender();
    }

    function trackAnswerChoices(question) {
      const items = question.type === "question_group" ? (question.items || []) : [question];
      for (const item of items) {
        if (!["single_select", "multi_select"].includes(item.type)) continue;
        if (CANONICAL_LEAD_FIELD_IDS.has(item.id)) continue;
        const values = item.type === "multi_select"
          ? (Array.isArray(state.answers[item.id]) ? state.answers[item.id] : [])
          : [state.answers[item.id]];
        for (const value of values) {
          const option = getOption(item, value);
          if (!option) continue;
          track("estimator_answer", {
            step_id: question.id,
            question_id: item.id,
            answer_id: option.value
          });
        }
      }
    }

    function buildBookingPayload(pr, serviceAreaStatus) {
      const estimatorId = cfg.estimatorId || cfg.meta?.estimatorId || "water-heater";
      const serviceName = cfg.serviceName || cfg.meta?.serviceName || "Water heater estimate request";
      if (!state.meta.lead_id) state.meta.lead_id = createLeadId();
      const answers = decisionAnswers();
      const resultOutcome = getWinningResultOutcome(cfg, answers);
      const selectedResultId = state.meta.selected_result_id || resultOutcome.winnerId;
      const selectedResult = getResultById(cfg, selectedResultId);
      const selectedResultUsesScoring = state.meta.selected_result_source === "highest_score" || (!state.meta.selected_result_id && Boolean(resultOutcome.winnerId));
      const payload = {
        estimatorId,
        leadId: state.meta.lead_id,
        quizId: estimatorId,
        quizName: cfg.quizName || cfg.title || serviceName,
        serviceName,
        name: state.answers.contact_name,
        phone: state.answers.contact_phone,
        email: state.answers.contact_email,
        street: state.answers.addr_street,
        unit: state.answers.addr_unit,
        city: state.answers.addr_city,
        state: state.answers.addr_state,
        zip: state.answers.addr_zip,
        country: state.answers.addr_country || cfg.defaultCountry || "United States",
        requireAddress: cfg.requireServiceAddress === true || cfg.require_service_address === true,
        source: cfg.source,
        campaign: cfg.campaign,
        campaignLabel: cfg.campaign,
        campaignId: cfg.campaignId,
        jobTypeId: cfg.jobTypeId,
        service: serviceName,
        questionId: state.currentId,
        answers,
        readableAnswers: buildReadableAnswers(cfg, qmap, answers),
        selectedResult: selectedResult ? {
          id: selectedResult.id,
          title: selectedResult.title || selectedResult.id,
          message: getResultMessage(selectedResult, answers),
          ...(cfg.result_reasons ? { reasons: resultReasons(selectedResult.id) } : {}),
          isTie: selectedResultUsesScoring ? resultOutcome.isTie : false,
          tiedResultIds: selectedResultUsesScoring ? resultOutcome.tiedResultIds : [],
          tieBreakerReason: selectedResultUsesScoring ? resultOutcome.tieBreakerReason : null,
          scores: selectedResultUsesScoring ? resultOutcome.scores : {}
        } : null,
        serviceArea: serviceAreaStatus || getServiceAreaStatus(cfg, state.answers, features, SERVICE_AREA_CACHE),
        attribution: getAttribution(),
        pageUrl: location.href,
        submittedAt: new Date().toISOString()
      };
      payload.resultEmailCheckpointSent = state.meta.result_email_delivered === true;

      const quoteReview = getQuoteReviewData();
      if (quoteReview) {
        payload.quoteReview = {
          headline: quoteReview.headline,
          quote: quoteReview.quote,
          low: quoteReview.low,
          high: quoteReview.high,
          comparisonStatus: quoteReview.comparisonStatusLabel,
          greenFlags: quoteReview.flags.green,
          redFlags: quoteReview.flags.red,
          questions: quoteReview.questions
        };
      }

      if (features.pricing && pr && !pr.suppressed) {
        payload.priceRange = `$${money(pr.low)}-$${money(pr.high)}`;
        payload.exactTotal = pr.exact;
        payload.pricing = { low: pr.low, high: pr.high, exact: pr.exact, items: pr.items };
      }

      if (features.permitLookup) {
        payload.permit = {
          done: state.meta.permit_done,
          city: state.answers.municipality_city,
          found: state.answers.municipality_found,
          fee: state.answers.permit_fee_usd,
          expansionTankRequired: state.answers.expansion_tank_required
        };
      }

      return payload;
    }

    function showSubmitMessage(el, type, text) {
      if (!el) return;
      el.style.display = "block";
      el.className = `note submitMessage ${type}`;
      el.textContent = text;
    }

    function getLeadCheckpointSig(stage, serviceAreaStatus) {
      return [
        stage,
        safeStr(state.answers.contact_name).toLowerCase(),
        normalizePhone(state.answers.contact_phone),
        safeStr(state.answers.contact_email).toLowerCase(),
        normalizeZip(state.answers.addr_zip),
        state.meta.selected_result_id || "",
        serviceAreaStatus?.eligible === false ? "out" : "in"
      ].join("|");
    }

    async function sendLeadCheckpoint(stage, serviceAreaStatus) {
      const sig = getLeadCheckpointSig(stage, serviceAreaStatus);
      state.meta.lead_checkpoint_sigs = state.meta.lead_checkpoint_sigs || {};
      if (state.meta.lead_checkpoint_sigs[stage] === sig) return { skippedDuplicate: true };

      const pricing = stage === "result_gate" && features.pricing ? sumPricing(cfg, qmap, state) : null;
      const payload = buildBookingPayload(pricing, serviceAreaStatus);
      payload.leadStage = stage;
      payload.bookingAction = "record_only";
      if (stage === "result_gate") payload.lifecycleEvent = "quiz_email_captured";

      try {
        const response = await fetch(getBookingEndpoint(), {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload)
        });
        const responseData = await response.json().catch(() => ({}));
        const serviceAreaAnalyticsStatus = getServiceAreaAnalyticsStatus(serviceAreaStatus);

        if (!response.ok) {
          console.warn(`Lead checkpoint failed with status ${response.status}`);
          track("estimator_lead_checkpoint_error", {
            lead_stage: stage,
            service_area_status: serviceAreaAnalyticsStatus,
            backend_status: "rejected",
            status_code: response.status,
            error_code: responseData?.code || "checkpoint_rejected"
          });
          return { ok: false, status: response.status };
        }

        state.meta.lead_checkpoint_sigs[stage] = sig;
        if (stage === "result_gate") {
          state.meta.result_email_delivered = responseData?.lifecycle?.delivered === true
            || responseData?.lifecycle?.duplicate === true;
        }
        saveState(state, cfg);
        track("estimator_lead_checkpoint", {
          lead_stage: stage,
          service_area_status: serviceAreaAnalyticsStatus,
          backend_status: responseData?.lifecycle?.delivered
            ? "provider_delivered"
            : responseData?.lifecycle?.configured && responseData?.lifecycle?.error
              ? "provider_failed"
              : "recorded",
          lifecycle_event: responseData?.lifecycle?.event?.eventName || ""
        });
        return responseData;
      } catch (error) {
        console.warn("Lead checkpoint failed:", error);
        track("estimator_lead_checkpoint_error", {
          lead_stage: stage,
          service_area_status: getServiceAreaAnalyticsStatus(serviceAreaStatus),
          backend_status: "request_failed",
          error_code: "request_failed"
        });
        return { ok: false, error: error?.message || "Lead checkpoint failed" };
      }
    }

    async function submitPayload() {
      const sharedServiceArea = await loadServiceAreaIfNeeded(features);
      const serviceAreaStatus = getServiceAreaStatus(cfg, state.answers, features, sharedServiceArea);
      const pr = features.pricing ? sumPricing(cfg, qmap, state) : null;
      const payload = buildBookingPayload(pr, serviceAreaStatus);
      payload.leadStage = "booking_submit";

      if (serviceAreaStatus.checked && !serviceAreaStatus.eligible) {
        return {
          ok: true,
          skippedBackend: true,
          outOfArea: true,
          message: `${serviceAreaStatus.title}. ${serviceAreaStatus.message}`
        };
      }

      if (!features.serviceTitanBooking) {
        return {
          ok: true,
          skippedBackend: true,
          message: "Submission captured locally. ServiceTitan booking is disabled for this quiz."
        };
      }

      const response = await fetch(getBookingEndpoint(), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(payload)
      });

      if (!response.ok) {
        let message = `Booking request failed with status ${response.status}`;
        try {
          const data = await response.json();
          if (data?.error) message = data.error;
        } catch {
          // Keep the generic status message when the endpoint did not return JSON.
        }
        throw new Error(message);
      }

      return await response.json().catch(() => ({ ok: true }));
    }

    function render() {
      saveState(state, cfg);

      if (shouldShowCover()) {
        renderCover();
        return;
      }
    
      const q = getQuestion(qmap, state.currentId);
      if (!q) {
        mount.innerHTML = "<p>Missing question in config.</p>";
        return;
      }
      if (applyQuestionDefaults(q, state.answers)) {
        saveState(state, cfg);
      }
      const isNewStep = q.id !== lastRenderedStepId;
      const submissionComplete = Boolean(
        q.submit_on_next === true
        && state.meta.submission_step_id === q.id
        && state.meta.submission_received_at
      );
    
      // refresh-on-loading: skip
      if (q.type === "loading_lookup") {
        state.currentId = q.next || state.currentId;
        saveState(state, cfg);
        scheduleRender();
        return;
      }
    
      destroyTooltips(mount);
      mount.innerHTML = "";
    
      const progress = calculateProgress(qmap, cfg, state);
    
      const pr = features.pricing ? sumPricing(cfg, qmap, state) : null;
      const showLivePricing = features.pricing && cfg?.pricing?.show_live_preview !== false && cfg?.pricing?.showLivePreview !== false;
      const preview = showLivePricing ? computePreviewLabel(pr) : null;
    
      const content = mk("div", { id: "step-content", class: `quiz_step-content quiz_step-content--${q.type}` });
    
      const canGoBack = !submissionComplete && state.history.length > 0;
      const isSubmitAction = q.type === "submit" || q.submit_on_next === true;
      const effectiveNextId = getEffectiveNextId(q);
      const hasInlineQuoteReviewCta = q.type === "result"
        && (q.result_type || q.resultType) === "quote_review"
        && Boolean(effectiveNextId);
      const hasNextAction = !submissionComplete
        && !hasInlineQuoteReviewCta
        && !(q.type === "result" && !effectiveNextId);
      const nextLabel = getEffectiveNextLabel(q, isSubmitAction ? (q.submit_label || "Submit") : "Next");
    
      const submitMessage = mk("div", {
        class: "note submitMessage",
        role: "status",
        "aria-live": "polite",
        style: "display:none"
      }, [""]);
      const backBtn = canGoBack
        ? mk("button", { class: "quiz_back-button", type: "button", onClick: handleBack }, ["Back"])
        : null;
      const startOverBtn = hasQuizProgress(cfg, state)
        ? mk("button", { class: "quiz_start-over-button", type: "button", onClick: handleStartOver }, ["Start over"])
        : null;
      const nextBtn = hasNextAction ? mk("button", {
        class: "quiz_next-button",
        type: "button",
        disabled: !isQuestionComplete(q, state.answers),
        onClick: async () => {
          nextBtn.disabled = true;
          const originalLabel = nextBtn.textContent;
          if (isSubmitAction) {
            track("estimator_submit_attempt", { step_id: q.id });
            nextBtn.textContent = "Submitting...";
            showSubmitMessage(submitMessage, "pending", q.pending_label || "Submitting...");
          }

          try {
            const result = await handleNext(q);
            if (isSubmitAction) {
              state.meta.submission_received_at = new Date().toISOString();
              state.meta.submission_step_id = q.id;
              saveState(state, cfg);
              track("estimator_submit_success", {
                step_id: q.id,
                dry_run: result?.dryRun === true,
                recorded_only: result?.skippedBackend === true,
                out_of_area: result?.outOfArea === true,
                service_area_status: result?.outOfArea === true
                  ? "out_of_area"
                  : getServiceAreaAnalyticsStatus(getStoredServiceAreaStatus(state)),
                backend_status: result?.dryRun === true
                  ? "dry_run"
                  : result?.skippedBackend === true
                    ? "skipped"
                    : "created",
                lifecycle_event: result?.lifecycle?.event?.eventName || ""
              });
              scheduleRender();
              return;
            }
          } catch (error) {
            console.error(error);
            if (isSubmitAction) {
              track("estimator_submit_error", {
                step_id: q.id,
                error_code: error?.code || "request_failed"
              });
              showSubmitMessage(submitMessage, "error", error?.message || "We couldn't submit this request. Please try again.");
            } else {
              alert(error?.message || "We couldn't submit this request. Please try again.");
            }
            nextBtn.disabled = !isQuestionComplete(q, state.answers);
            nextBtn.textContent = originalLabel;
          }
        }
      }, [nextLabel]) : null;
    
      const nav = submissionComplete
        ? null
        : mk("div", { class: "quiz_nav-actions" }, [backBtn, startOverBtn, nextBtn]);
    
      // preview nodes (so we don't querySelector before they exist)
      const previewLabelEl = showLivePricing ? mk("span", {}, [preview.label]) : null;
      const buildStartingRangeCards = (scenarios = []) => scenarios.map((scenario) => mk("div", { class: "quiz_starting-range" }, [
        mk("div", { class: "quiz_starting-range-label" }, [scenario.label]),
        mk("div", { class: "quiz_starting-range-value" }, [`$${money(scenario.low)}-$${money(scenario.high)}`]),
        scenario.description ? mk("div", { class: "quiz_starting-range-description" }, [scenario.description]) : null
      ]));
      const previewScenariosEl = showLivePricing ? mk("div", {
        class: "quiz_starting-ranges",
        style: preview.mode === "scenarios" ? "" : "display:none"
      }, buildStartingRangeCards(preview.scenarios)) : null;
      const previewPriceEl = showLivePricing ? mk("div", {
        class: "quiz_price-preview-value previewPrice",
        "aria-live": "polite",
        "aria-atomic": "true",
        style: preview.mode === "scenarios" ? "display:none" : ""
      }, [preview.value]) : null;
      const previewSubEl = showLivePricing ? mk("div", { class: "quiz_price-preview-sub previewSub" }, [preview.sub]) : null;
      const previewTop = showLivePricing ? mk("div", { class: "quiz_price-preview-top previewTop" }, [
        previewLabelEl,
        preview.disclaimer ? tooltip(preview.disclaimer) : null
      ]) : null;
    
      const previewEl = showLivePricing ? mk("div", { class: `quiz_price-preview preview is-${preview.mode}` }, [
        previewTop,
        previewScenariosEl,
        previewPriceEl,
        previewSubEl
      ]) : null;
    
      const ui = {
        updateNextDisabled: () => {
          if (nextBtn) nextBtn.disabled = !isQuestionComplete(q, state.answers);
        },
        updatePreview: () => {
          if (!showLivePricing) return;
          const pr2 = sumPricing(cfg, qmap, state);
          const p2 = computePreviewLabel(pr2);
          previewLabelEl.textContent = p2.label;
          previewPriceEl.textContent = p2.value;
          previewSubEl.textContent = p2.sub;
          previewEl.className = `quiz_price-preview preview is-${p2.mode}`;
          previewPriceEl.style.display = p2.mode === "scenarios" ? "none" : "";
          previewScenariosEl.style.display = p2.mode === "scenarios" ? "" : "none";
          previewScenariosEl.replaceChildren(...buildStartingRangeCards(p2.scenarios));
        }
      };
    
      // body
      if (submissionComplete) renderSubmissionSuccess(q, content);
      else if (q.type === "single_select") renderSingleSelect(q, content, ui);
      else if (q.type === "multi_select") renderMultiSelect(q, content, ui);
      else if (q.type === "slider") renderSlider(q, content, ui);
      else if (q.type === "form") renderForm(q, content, ui);
      else if (q.type === "question_group") renderQuestionGroup(q, content, ui);
      else if (q.type === "result") renderResult(q, content, pr);
      else if (q.type === "summary") renderSummary(q, content, pr);
      else if (q.type === "submit") content.appendChild(mk("div", { class: "note" }, [q.note || "Submit when you are ready."]));
      else if (q.type === "content" && q.html?.trim()) content.appendChild(mk("div", { class: "contentBlock", html: q.html }));

      const hideHeader = submissionComplete || q.hide_header === true || q.hideHeader === true;
      const questionHeader = hideHeader ? null : mk("div", { class: "quiz-question-content" }, [
          mk("div", { class: "quiz_heading-tooltip-icon-wrapper" }, [
            mk("div", { class: "quiz_question-title" }, [q.title || ""]),
            (q.tip || q.help || q.tooltip) ? tooltip(q.tip || q.help || q.tooltip) : null
          ]),
          q.subtitle ? mk("div", { class: "quiz_question-subtitle" }, [q.subtitle]) : null,
          renderQuestionImage(q)
        ]);

      const consentNoteText = !submissionComplete ? safeStr(q.consent_note || q.consentNote) : "";
      const consentNote = consentNoteText
        ? mk("p", { class: "quiz_consent-note" }, [consentNoteText])
        : null;

      const step = mk("div", { class: `quiz_changable-content quiz-step-${q.type}${isNewStep ? " is-entering" : ""}` }, [
        questionHeader,
        q.type === "content" && !q.html?.trim() ? null : content,
        submitMessage,
        nav,
        consentNote
      ]);

      const container = mk("div", { class: "quiz_form-component" }, [
        mk("div", { class: "quiz_main-content" }, [
          q.hide_progress === true || q.hideProgress === true ? null : renderProgress(progress, lastRenderedProgressPercent),
          previewEl,
          step
        ])
      ]);
      mount.appendChild(container);
      animateProgressBar(progress);
      initializeTooltips(container);
      if (isNewStep && lastRenderedStepId !== null && typeof mount.getBoundingClientRect === "function") {
        const rect = mount.getBoundingClientRect();
        if (rect.top < 0 && typeof mount.scrollIntoView === "function") {
          mount.scrollIntoView({ behavior: "smooth", block: "start" });
        }
      }
      if (isNewStep && lastTrackedStepId !== q.id) {
        track("estimator_step_view", {
          step_id: q.id,
          step_type: q.type,
          step_number: progress.currentStep,
          step_total: progress.total,
          progress_percent: progress.percent
        });
        if (q.type === "result") {
          track("estimator_result_view", {
            result_id: q.id,
            service_area_status: getServiceAreaAnalyticsStatus(getStoredServiceAreaStatus(state))
          });
        }
        lastTrackedStepId = q.id;
      }
      lastRenderedStepId = q.id;
    }


    render();
  }

  if (typeof document !== "undefined") {
    if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", boot);
    else boot();
  }

  if (typeof module !== "undefined" && module.exports) {
    module.exports = {
      ALLOWED_CHOICE_LAYOUTS,
      ALLOWED_GROUP_LAYOUTS,
      answersOnPath,
      boot,
      buildReadableAnswers,
      calculatePrice,
      calculateProgress,
      classifyAttribution,
      defaultState,
      formatSliderValue,
      generatePriceRange,
      getChoiceNext,
      getResultMessage,
      getResultReasons,
      matchesConditionMap,
      getFeatures,
      getOptionBadge,
      getOptionImageAlt,
      getOptionPrice,
      getOptionPriceImpact,
      getPriceDisplayState,
      getQuoteComparison,
      getResultScores,
      getServiceAreaStatus,
      getSliderConfig,
      getSliderPrice,
      getVisibleOptions,
      getWinningResultOutcome,
      indexQuestions,
      isOptionVisible,
      isQuestionComplete,
      isSliderUnknownValue,
      normalizeSliderValue,
      normalizeZip,
      parseCurrencyAmount,
      resolveAssetUrl,
      resolveChoiceLayout,
      roundPrice,
      sanitizeAnalyticsDetails,
      sumPricing,
      validateField
    };
  }

})();

