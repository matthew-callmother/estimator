const { randomUUID } = require("crypto");
const { sendQuizResultEmail } = require("../lib/loops-email");
const { sendKlaviyoEvent } = require("../lib/klaviyo-email");

let cachedToken = null;
const cachedCampaignLookups = new Map();
const CAMPAIGN_CACHE_HIT_TTL_MS = 15 * 60 * 1000;
const CAMPAIGN_CACHE_MISS_TTL_MS = 5 * 60 * 1000;
const CAMPAIGN_CACHE_MAX_ENTRIES = 200;

const ENVIRONMENTS = {
  integration: {
    authBaseUrl: "https://auth-integration.servicetitan.io",
    apiBaseUrl: "https://api-integration.servicetitan.io"
  },
  production: {
    authBaseUrl: "https://auth.servicetitan.io",
    apiBaseUrl: "https://api.servicetitan.io"
  }
};

const SERVICETITAN_DEFAULTS = {
  source: "Website Estimator",
  bookingProvider: "85648468",
  businessUnitId: 1357,
  campaign: "Website Water Heater Estimator",
  customerType: "Residential",
  phoneContactType: "MobilePhone"
};

module.exports = async function handler(req, res) {
  setCorsHeaders(req, res);

  if (req.method === "OPTIONS") {
    return res.status(204).end();
  }

  if (req.method !== "POST") {
    return res.status(405).json({ error: "Use POST for booking requests." });
  }

  try {
    const form = readBody(req);
    const recordOnly = isRecordOnlyLead(form);
    const emailCheckpoint = isEmailLifecycleCheckpoint(form);
    const validationError = recordOnly
      ? (emailCheckpoint ? validateEmailCheckpoint(form) : validateLead(form))
      : validateBooking(form);

    if (validationError) {
      return res.status(400).json({ error: validationError });
    }

    if (recordOnly) {
      console.log("Lead record-only request received", {
        leadStage: form.leadStage || "result_gate",
        leadId: cleanString(form.leadId) || null,
        quizId: form.quizId || form.estimatorId || null,
        hasWebhook: Boolean(process.env.LEAD_WEBHOOK_URL || process.env.ZAPIER_LEAD_WEBHOOK_URL),
        hasName: Boolean(form.name),
        hasEmail: Boolean(form.email),
        hasPhone: Boolean(form.phone),
        zip: cleanString(form.zip) || null
      });

      const lead = await sendLeadWebhook(form, {
        leadStage: form.leadStage || "result_gate",
        serviceTitanStatus: "not_requested"
      });
      const lifecycle = emailCheckpoint
        ? await publishEmailLifecycleEvent("quiz_email_captured", form)
        : null;

      return res.status(200).json({
        ok: true,
        recordedOnly: true,
        lead,
        lifecycle
      });
    }

    const resolvedCampaignId = process.env.SERVICETITAN_DRY_RUN === "true"
      ? undefined
      : await resolveServiceTitanCampaignId(form);
    const booking = buildServiceTitanBooking(form, resolvedCampaignId);

    if (process.env.SERVICETITAN_DRY_RUN === "true") {
      const lead = await sendLeadWebhook(form, {
        leadStage: form.leadStage || "booking_submit",
        serviceTitanStatus: "dry_run"
      });
      const lifecycle = previewEmailLifecycleEvent("booking_completed", form, {
        dryRun: true
      });

      return res.status(200).json({
        ok: true,
        dryRun: true,
        message: "Booking accepted. Dry run is enabled, so nothing was sent to ServiceTitan.",
        booking,
        lead,
        lifecycle
      });
    }

    let result;
    try {
      result = await createServiceTitanBooking(booking);
    } catch (error) {
      await sendLeadWebhook(form, {
        leadStage: "booking_failed",
        serviceTitanStatus: "failed",
        serviceTitanError: error.message,
        serviceTitanCode: error.publicCode || "servicetitan_booking_failed"
      });
      throw error;
    }

    const bookingId = result.id ?? result.bookingId ?? null;
    const lead = await sendLeadWebhook(form, {
      leadStage: form.leadStage || "booking_submit",
      serviceTitanStatus: "created",
      serviceTitanBookingId: bookingId
    });
    const lifecycle = await publishEmailLifecycleEvent("booking_completed", form, {
      serviceTitanBookingId: bookingId
    });

    return res.status(200).json({
      ok: true,
      bookingId,
      lead,
      lifecycle
    });
  } catch (error) {
    console.error("Booking submission failed", {
      message: error.message,
      code: error.publicCode || "servicetitan_booking_failed",
      statusCode: error.statusCode || 500,
      diagnostics: error.diagnostics || null
    });
    return res.status(error.statusCode || 500).json({
      error: error.statusCode
        ? error.message
        : "We received the request, but could not send it to ServiceTitan.",
      code: error.publicCode || "servicetitan_booking_failed",
      diagnostics: error.diagnostics || null
    });
  }
};

function setCorsHeaders(req, res) {
  const configured = cleanString(process.env.BOOKING_ALLOWED_ORIGIN) || "*";
  if (configured === "*") {
    res.setHeader("Access-Control-Allow-Origin", "*");
  } else {
    const allowed = configured.split(",").map((origin) => origin.trim()).filter(Boolean);
    const requestOrigin = cleanString(req?.headers?.origin);
    if (requestOrigin && allowed.includes(requestOrigin)) {
      res.setHeader("Access-Control-Allow-Origin", requestOrigin);
      res.setHeader("Vary", "Origin");
    } else if (allowed[0]) {
      res.setHeader("Access-Control-Allow-Origin", allowed[0]);
      res.setHeader("Vary", "Origin");
    }
  }
  res.setHeader("Access-Control-Allow-Methods", "POST, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");
}

function readBody(req) {
  if (!req.body) return {};
  if (typeof req.body === "string") {
    try {
      return JSON.parse(req.body);
    } catch {
      const error = new Error("Request body must be valid JSON.");
      error.statusCode = 400;
      throw error;
    }
  }
  return req.body;
}

function isRecordOnlyLead(form) {
  return form.bookingAction === "record_only" || form.leadStage === "result_gate" || form.leadStage === "partial";
}

function isEmailLifecycleCheckpoint(form) {
  return form.lifecycleEvent === "quiz_email_captured" || form.leadStage === "result_gate";
}

function validateLead(form) {
  if (!form.name || String(form.name).trim().length < 2) {
    return "Please include the customer's name.";
  }

  if (!form.phone && !form.email) {
    return "Please include a phone number or email.";
  }

  return null;
}

function validateEmailCheckpoint(form) {
  if (!form.name || String(form.name).trim().length < 2) {
    return "Please include the customer's name.";
  }

  const email = cleanString(form.email);
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    return "Please include a valid email address.";
  }

  if (!/^\d{5}$/.test(cleanString(form.zip) || "")) {
    return "Please include a valid 5-digit ZIP code.";
  }

  return null;
}

function validateBooking(form) {
  const leadError = validateLead(form);
  if (leadError) return leadError;

  if (form.requireAddress === true) {
    if (!cleanString(form.street) || !cleanString(form.city) || !cleanString(form.state) || !cleanString(form.zip)) {
      return "Please include the complete service address.";
    }
  }

  return null;
}

function buildServiceTitanBooking(form, resolvedCampaignId) {
  const businessUnitId = numberOrUndefined(process.env.SERVICETITAN_BUSINESS_UNIT_ID || SERVICETITAN_DEFAULTS.businessUnitId);
  const jobTypeId = numberOrUndefined(form.jobTypeId || process.env.SERVICETITAN_JOB_TYPE_ID);
  const campaignId = getCampaignId(form, resolvedCampaignId);
  const campaignLabel = cleanString(form.campaignLabel || form.campaign || process.env.SERVICETITAN_CAMPAIGN || SERVICETITAN_DEFAULTS.campaign);
  const source = cleanString(form.source || process.env.SERVICETITAN_SOURCE || SERVICETITAN_DEFAULTS.source);
  const submittedAt = new Date().toISOString();
  const summary = buildSummary({ ...form, campaignLabel }, submittedAt);

  return removeEmptyValues({
    source,
    name: String(form.name).trim(),
    address: buildAddress(form),
    contacts: buildContacts(form),
    customerType: process.env.SERVICETITAN_CUSTOMER_TYPE || SERVICETITAN_DEFAULTS.customerType,
    start: submittedAt,
    summary,
    campaignId,
    businessUnitId,
    jobTypeId,
    priority: undefined,
    isFirstTimeClient: true,
    isSendConfirmationEmail: false,
    externalId: `wh-booking-${randomUUID()}`
  });
}

function buildAddress(form) {
  const street = cleanString(form.street);
  const city = cleanString(form.city);
  const state = cleanString(form.state);
  const zip = cleanString(form.zip);
  if (!street || !city || !state || !zip) return undefined;

  return removeEmptyValues({
    street,
    unit: cleanString(form.unit),
    city,
    state,
    zip,
    country: formatCountry(cleanString(form.country) || "United States")
  });
}

function buildContacts(form) {
  return [
    cleanString(form.phone) ? {
      type: process.env.SERVICETITAN_PHONE_CONTACT_TYPE || SERVICETITAN_DEFAULTS.phoneContactType,
      value: cleanString(form.phone),
      memo: "Estimator phone"
    } : null,
    cleanString(form.email) ? {
      type: "Email",
      value: cleanString(form.email),
      memo: "Estimator email"
    } : null
  ].filter(Boolean);
}

function getAttributionTouches(form) {
  return [
    form?.attribution?.lastTouch,
    form?.attribution?.current,
    form?.attribution?.firstTouch
  ].filter((touch) => touch && typeof touch === "object");
}

function getAttributionCampaignName(form) {
  for (const touch of getAttributionTouches(form)) {
    const campaign = cleanString(touch.campaign || touch.utms?.utm_campaign);
    if (campaign) return campaign;
  }
  return undefined;
}

function getCampaignId(form, resolvedCampaignId) {
  const map = parseCampaignIdMap(process.env.SERVICETITAN_CAMPAIGN_ID_MAP || process.env.SERVICETITAN_UTM_CAMPAIGN_ID_MAP);
  const exactMappedId = getExactCampaignMapMatch(form, map);
  if (exactMappedId) return exactMappedId;

  const liveId = numberOrUndefined(resolvedCampaignId);
  if (liveId) return liveId;

  const fallbackMappedId = getFallbackCampaignMapMatch(form, map);
  return numberOrUndefined(fallbackMappedId || form.campaignId || process.env.SERVICETITAN_CAMPAIGN_ID);
}

function getExactCampaignMapMatch(form, map) {
  if (!map) return undefined;
  for (const touch of getAttributionTouches(form)) {
    const key = cleanString(touch.campaign || touch.utms?.utm_campaign);
    if (!key) continue;
    const id = numberOrUndefined(map[key] || map[key.toLowerCase()]);
    if (id) return id;
  }
  return undefined;
}

function getFallbackCampaignMapMatch(form, map) {
  if (!map) return undefined;
  const touches = getAttributionTouches(form);
  const lookup = (value) => {
    const key = cleanString(value);
    if (!key) return undefined;
    return numberOrUndefined(map[key] || map[key.toLowerCase()]);
  };

  // 1. source/medium combo match (e.g. "google/cpc", "facebook/paid_social")
  for (const touch of touches) {
    const source = cleanString(touch.utms?.utm_source || touch.source);
    const medium = cleanString(touch.utms?.utm_medium || touch.medium);
    if (source && medium) {
      const id = lookup(`${source}/${medium}`);
      if (id) return id;
    }
  }

  // 2. source match (e.g. "google", "facebook", "klaviyo")
  for (const touch of touches) {
    const id = lookup(touch.utms?.utm_source || touch.source);
    if (id) return id;
  }

  // 3. channel fallback (e.g. "paid_search", "paid_social", "organic_search")
  for (const touch of touches) {
    const id = lookup(touch.channel);
    if (id) return id;
  }

  return undefined;
}

async function resolveServiceTitanCampaignId(form) {
  if (process.env.SERVICETITAN_CAMPAIGN_LOOKUP === "false") return undefined;

  const map = parseCampaignIdMap(process.env.SERVICETITAN_CAMPAIGN_ID_MAP || process.env.SERVICETITAN_UTM_CAMPAIGN_ID_MAP);
  if (getExactCampaignMapMatch(form, map)) return undefined;

  const campaignName = getAttributionCampaignName(form);
  if (!campaignName) return undefined;

  const cacheKey = `${process.env.SERVICETITAN_ENV || "integration"}:${campaignName.toLowerCase()}`;
  const cached = cachedCampaignLookups.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return cached.id;
  }

  try {
    const id = await lookupServiceTitanCampaignByName(campaignName);
    if (cachedCampaignLookups.size >= CAMPAIGN_CACHE_MAX_ENTRIES) {
      const oldestKey = cachedCampaignLookups.keys().next().value;
      if (oldestKey !== undefined) cachedCampaignLookups.delete(oldestKey);
    }
    cachedCampaignLookups.set(cacheKey, {
      id,
      expiresAt: Date.now() + (id ? CAMPAIGN_CACHE_HIT_TTL_MS : CAMPAIGN_CACHE_MISS_TTL_MS)
    });
    return id;
  } catch (error) {
    console.warn("ServiceTitan campaign lookup skipped:", error.message);
    return undefined;
  }
}

async function lookupServiceTitanCampaignByName(campaignName) {
  const env = getEnvironment();
  const tenantId = cleanString(process.env.SERVICETITAN_TENANT_ID);
  const appKey = cleanString(process.env.SERVICETITAN_APP_KEY);
  if (!tenantId || !appKey || !process.env.SERVICETITAN_CLIENT_ID || !process.env.SERVICETITAN_CLIENT_SECRET) {
    return undefined;
  }

  const params = new URLSearchParams({
    name: campaignName,
    active: "True",
    pageSize: "50"
  });
  const url = `${env.apiBaseUrl}/marketing/v2/tenant/${encodeURIComponent(tenantId)}/campaigns?${params.toString()}`;
  const fetchCampaigns = async (token) => fetch(url, {
    method: "GET",
    headers: {
      "Authorization": `Bearer ${token}`,
      "ST-App-Key": appKey
    },
    signal: AbortSignal.timeout(4000)
  });

  let token = await getAccessToken(env);
  let response = await fetchCampaigns(token);
  if (response.status === 401) {
    cachedToken = null;
    token = await getAccessToken(env);
    response = await fetchCampaigns(token);
  }

  if (!response.ok) {
    console.warn("ServiceTitan campaign lookup returned non-OK status", {
      status: response.status,
      campaignName
    });
    return undefined;
  }

  const text = await response.text();
  const data = parseJsonResponse(text);
  const rows = Array.isArray(data?.data) ? data.data : [];
  const target = campaignName.toLowerCase();
  const match = rows.find((row) => cleanString(row?.name)?.toLowerCase() === target);
  return numberOrUndefined(match?.id);
}

function parseCampaignIdMap(value) {
  const text = cleanString(value);
  if (!text) return null;

  try {
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return null;

    return Object.entries(parsed).reduce((out, [key, id]) => {
      const cleanKey = cleanString(key);
      const cleanId = numberOrUndefined(id);
      if (cleanKey && cleanId) {
        out[cleanKey] = cleanId;
        out[cleanKey.toLowerCase()] = cleanId;
      }
      return out;
    }, {});
  } catch {
    console.warn("SERVICETITAN_CAMPAIGN_ID_MAP is not valid JSON.");
    return null;
  }
}

function buildSummary(form, submittedAt) {
  const sections = [
    summarySection("Quiz Submitted", [
      form.quizName || form.serviceName || form.service || "Website booking request",
      form.quizId || form.estimatorId ? `Quiz ID: ${form.quizId || form.estimatorId}` : null,
      form.campaignLabel ? `Campaign: ${form.campaignLabel}` : null
    ]),
    summarySection("Customer", [
      form.name ? `Name: ${form.name}` : null,
      form.phone ? `Phone: ${form.phone}` : null,
      form.email ? `Email: ${form.email}` : null
    ]),
    summarySection("Service Address", [
      form.street ? `Street: ${form.street}` : null,
      form.unit ? `Unit: ${form.unit}` : null,
      form.city || form.state || form.zip ? `City/State/ZIP: ${[form.city, form.state, form.zip].filter(Boolean).join(", ")}` : null,
      form.country ? `Country: ${form.country}` : null
    ]),
    summarySection("Quiz Answers", formatReadableAnswers(form)),
    summarySection("Pricing", [
      form.priceRange ? `Estimated price range: ${form.priceRange}` : null,
      form.exactTotal !== undefined ? `Exact total: $${form.exactTotal}` : null
    ]),
    summarySection("Permit", formatPermit(form.permit)),
    summarySection("Recommendation", formatRecommendation(form.recommendation || form.selectedResult)),
    summarySection("Quote Review", formatQuoteReview(form.quoteReview)),
    summarySection("Attribution", formatAttribution(form.attribution)),
    summarySection("Page / Tracking", [
      form.leadId ? `Lead ID: ${form.leadId}` : null,
      form.pageUrl ? `Page URL: ${form.pageUrl}` : null,
      form.submittedAt ? `Browser submitted at: ${form.submittedAt}` : null,
      `Server submitted at: ${submittedAt}`
    ]),
    form.notes ? summarySection("Notes", [form.notes]) : null
  ];

  return sections.filter(Boolean).join("\n\n");
}

function formatAttribution(attribution) {
  if (!attribution || typeof attribution !== "object") return [];

  return [
    ...formatAttributionTouch("Current", attribution.current),
    ...formatAttributionTouch("First touch", attribution.firstTouch),
    ...formatAttributionTouch("Last touch", attribution.lastTouch)
  ];
}

function formatAttributionTouch(label, touch) {
  if (!touch || typeof touch !== "object") return [];

  const clickIds = touch.clickIds && typeof touch.clickIds === "object"
    ? Object.entries(touch.clickIds).map(([key, value]) => `${key}=${value}`).join(", ")
    : "";

  return [
    touch.channel ? `${label} channel: ${touch.channel}` : null,
    touch.source ? `${label} source: ${touch.source}` : null,
    touch.medium ? `${label} medium: ${touch.medium}` : null,
    touch.campaign ? `${label} campaign: ${touch.campaign}` : null,
    touch.term ? `${label} term: ${touch.term}` : null,
    touch.content ? `${label} content: ${touch.content}` : null,
    clickIds ? `${label} click IDs: ${clickIds}` : null,
    touch.referrer ? `${label} referrer: ${touch.referrer}` : null,
    touch.landingPageUrl ? `${label} landing page: ${touch.landingPageUrl}` : null,
    touch.pageUrl ? `${label} page URL: ${touch.pageUrl}` : null,
    touch.timestamp ? `${label} timestamp: ${touch.timestamp}` : null
  ].filter(Boolean);
}

function buildEmailLifecycleEvent(eventName, form, context = {}) {
  const serviceArea = form.serviceArea && typeof form.serviceArea === "object"
    ? form.serviceArea
    : {};
  const serviceAreaChecked = serviceArea.checked === true;
  const serviceAreaEligible = serviceAreaChecked ? serviceArea.eligible === true : null;
  const recommendation = form.selectedResult || form.recommendation || {};

  return removeEmptyValues({
    eventName,
    leadId: cleanString(form.leadId) || `est-lead-${randomUUID()}`,
    occurredAt: new Date().toISOString(),
    quiz: removeEmptyValues({
      id: cleanString(form.quizId || form.estimatorId),
      name: cleanString(form.quizName || form.serviceName || form.service)
    }),
    contact: removeEmptyValues({
      name: cleanString(form.name),
      email: cleanString(form.email),
      zip: cleanString(form.zip)
    }),
    result: removeEmptyValues({
      id: cleanString(recommendation.id),
      title: cleanString(recommendation.title)
    }),
    serviceArea: removeEmptyValues({
      checked: serviceAreaChecked,
      eligible: serviceAreaEligible,
      status: serviceAreaChecked
        ? (serviceAreaEligible ? "in_area" : "out_of_area")
        : "unchecked",
      zip: cleanString(serviceArea.zip || form.zip)
    }),
    attribution: form.attribution && typeof form.attribution === "object" ? form.attribution : undefined,
    pageUrl: cleanString(form.pageUrl),
    submittedAt: cleanString(form.submittedAt),
    booking: eventName === "booking_completed" ? removeEmptyValues({
      id: context.serviceTitanBookingId ?? undefined,
      completed: context.dryRun !== true,
      dryRun: context.dryRun === true
    }) : undefined
  });
}

function previewEmailLifecycleEvent(eventName, form, context = {}) {
  return {
    provider: cleanString(process.env.EMAIL_LIFECYCLE_PROVIDER) || "disabled",
    configured: false,
    delivered: false,
    preview: true,
    event: buildEmailLifecycleEvent(eventName, form, context)
  };
}

async function publishEmailLifecycleEvent(eventName, form, context = {}) {
  const provider = (cleanString(process.env.EMAIL_LIFECYCLE_PROVIDER) || "disabled").toLowerCase();
  if (provider === "klaviyo" && process.env.SERVICETITAN_DRY_RUN === "true") {
    return previewEmailLifecycleEvent(eventName, form, context);
  }
  const lifecycle = {
    provider,
    configured: false,
    delivered: false,
    event: buildEmailLifecycleEvent(eventName, form, context)
  };

  if (provider === "disabled") return lifecycle;

  if (provider === "klaviyo") {
    return { ...lifecycle, ...await sendKlaviyoEvent(lifecycle.event, form) };
  }

  if (provider === "loops") {
    const shouldSendResult = eventName === "quiz_email_captured"
      || (eventName === "booking_completed" && form.resultEmailCheckpointSent !== true);
    if (!shouldSendResult || !cleanString(form.email)) return lifecycle;
    const result = await sendQuizResultEmail(lifecycle.event, form);
    return { ...lifecycle, ...result };
  }

  console.warn("Email lifecycle provider is not implemented", {
    provider,
    eventName,
    quizId: lifecycle.event.quiz?.id || null
  });
  return { ...lifecycle, configured: false, error: "unsupported_provider" };
}

async function sendLeadWebhook(form, context = {}) {
  const webhookUrl = cleanString(process.env.LEAD_WEBHOOK_URL || process.env.ZAPIER_LEAD_WEBHOOK_URL);
  if (!webhookUrl) {
    console.log("Lead webhook not configured", {
      leadStage: context.leadStage || form.leadStage || "unknown",
      quizId: form.quizId || form.estimatorId || null
    });
    return { configured: false, recorded: false };
  }

  const payload = buildLeadWebhookPayload(form, context);
  console.log("Sending lead webhook", {
    leadStage: payload.leadStage,
    leadId: payload.leadId || null,
    quizId: payload.quizId,
    serviceAreaEligible: payload.serviceAreaEligible,
    hasEmail: Boolean(payload.email),
    hasPhone: Boolean(payload.phone)
  });

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 2500);

  try {
    const response = await fetch(webhookUrl, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(payload),
      signal: controller.signal
    });
    clearTimeout(timeout);

    if (!response.ok) {
      console.warn("Lead webhook failed", {
        status: response.status,
        statusText: response.statusText,
        leadStage: payload.leadStage,
        quizId: payload.quizId
      });
      return { configured: true, recorded: false, status: response.status };
    }

    console.log("Lead webhook recorded", {
      status: response.status,
      leadStage: payload.leadStage,
      leadId: payload.leadId || null,
      quizId: payload.quizId
    });

    return { configured: true, recorded: true, status: response.status };
  } catch (error) {
    clearTimeout(timeout);
    console.warn("Lead webhook failed", {
      message: error.message,
      leadStage: payload.leadStage,
      quizId: payload.quizId
    });
    return { configured: true, recorded: false, error: error.message };
  }
}

function buildLeadWebhookPayload(form, context = {}) {
  const recommendation = form.recommendation || form.selectedResult || {};
  const serviceArea = { ...form.serviceArea };
  // Older quiz clients include rejection copy even for approved ZIPs.
  if (serviceArea.checked !== true || serviceArea.eligible !== false) {
    delete serviceArea.title;
    delete serviceArea.message;
  }
  const readableAnswers = formatReadableAnswers(form);

  return removeEmptyValues({
    serverReceivedAt: new Date().toISOString(),
    browserSubmittedAt: form.submittedAt,
    leadId: form.leadId,
    leadStage: context.leadStage || form.leadStage || "unknown",
    quizName: form.quizName || form.serviceName || form.service,
    quizId: form.quizId || form.estimatorId,
    serviceName: form.serviceName || form.service,
    campaign: form.campaignLabel || form.campaign,
    source: form.source,
    attributionChannel: form.attribution?.lastTouch?.channel || form.attribution?.current?.channel,
    attributionSource: form.attribution?.lastTouch?.source || form.attribution?.current?.source,
    attributionMedium: form.attribution?.lastTouch?.medium || form.attribution?.current?.medium,
    attributionCampaign: form.attribution?.lastTouch?.campaign || form.attribution?.current?.campaign,
    attributionFirstTouch: form.attribution?.firstTouch ? JSON.stringify(form.attribution.firstTouch) : undefined,
    attributionLastTouch: form.attribution?.lastTouch ? JSON.stringify(form.attribution.lastTouch) : undefined,
    serviceAreaChecked: serviceArea.checked,
    serviceAreaEligible: serviceArea.eligible,
    serviceAreaZip: serviceArea.zip || form.zip,
    serviceAreaTitle: serviceArea.title,
    serviceAreaMessage: serviceArea.message,
    name: form.name,
    email: form.email,
    phone: form.phone,
    street: form.street,
    unit: form.unit,
    city: form.city,
    state: form.state,
    zip: form.zip,
    country: form.country,
    resultId: recommendation.id,
    resultTitle: recommendation.title,
    quoteReview: form.quoteReview ? JSON.stringify(form.quoteReview) : undefined,
    tieDetected: recommendation.isTie,
    tiedResultIds: Array.isArray(recommendation.tiedResultIds) ? recommendation.tiedResultIds.join(", ") : undefined,
    tieBreakerReason: recommendation.tieBreakerReason,
    pageUrl: form.pageUrl,
    priceRange: form.priceRange,
    exactTotal: form.exactTotal,
    answers: readableAnswers.join("\n"),
    serviceTitanStatus: context.serviceTitanStatus,
    serviceTitanBookingId: context.serviceTitanBookingId,
    serviceTitanError: context.serviceTitanError,
    serviceTitanCode: context.serviceTitanCode,
    rawPayload: JSON.stringify(form.serviceArea ? { ...form, serviceArea } : form)
  });
}

function summarySection(title, lines) {
  const cleanLines = (lines || []).filter(Boolean);
  if (!cleanLines.length) return null;
  return [`${title}:`, ...cleanLines].join("\n");
}

function formatReadableAnswers(form) {
  if (Array.isArray(form.readableAnswers) && form.readableAnswers.length) {
    return form.readableAnswers.map((item) => {
      const question = cleanString(item.question) || cleanString(item.questionId) || "Question";
      const answer = cleanString(item.answer) || cleanString(item.value) || "";
      return answer ? `${question}: ${answer}` : question;
    });
  }

  if (!form.answers || typeof form.answers !== "object") return [];
  return Object.entries(form.answers).map(([key, value]) => `${key}: ${formatSummaryValue(value)}`);
}

function formatPermit(permit) {
  if (!permit || typeof permit !== "object") return [];

  return [
    permit.done !== undefined ? `Lookup completed: ${permit.done ? "Yes" : "No"}` : null,
    permit.city ? `Municipality: ${permit.city}` : null,
    permit.found !== undefined ? `Municipality found: ${permit.found ? "Yes" : "No"}` : null,
    permit.fee !== undefined && permit.fee !== null ? `Permit fee: $${permit.fee}` : null,
    permit.expansionTankRequired !== undefined ? `Expansion tank required: ${permit.expansionTankRequired ? "Yes" : "No"}` : null
  ].filter(Boolean);
}

function formatRecommendation(recommendation) {
  if (!recommendation) return [];
  if (typeof recommendation === "string") return [recommendation];
  if (Array.isArray(recommendation)) return recommendation.map(formatSummaryValue);
  if (typeof recommendation === "object") {
    if (recommendation.title || recommendation.message || recommendation.id) {
      return [
        recommendation.title ? `Result: ${recommendation.title}` : null,
        recommendation.id ? `Result ID: ${recommendation.id}` : null,
        recommendation.isTie ? `Tie detected: ${formatSummaryValue(recommendation.tiedResultIds || [])}` : null,
        recommendation.tieBreakerReason ? `Tie-breaker reason: ${recommendation.tieBreakerReason}` : null,
        recommendation.message ? `Message: ${recommendation.message}` : null
      ].filter(Boolean);
    }
    return Object.entries(recommendation).map(([key, value]) => `${key}: ${formatSummaryValue(value)}`);
  }
  return [formatSummaryValue(recommendation)];
}

function formatQuoteReview(review) {
  if (!review || typeof review !== "object") return [];

  return [
    review.quote !== undefined ? `Customer quote: $${review.quote}` : null,
    review.low !== undefined && review.high !== undefined ? `Typical range: $${review.low}-$${review.high}` : null,
    review.comparisonStatus ? `Price check: ${review.comparisonStatus}` : null,
    review.headline ? `Review: ${review.headline}` : null,
    Array.isArray(review.greenFlags) && review.greenFlags.length ? `Green flags: ${review.greenFlags.join("; ")}` : null,
    Array.isArray(review.redFlags) && review.redFlags.length ? `Red flags: ${review.redFlags.join("; ")}` : null,
    Array.isArray(review.questions) && review.questions.length ? `Questions to ask: ${review.questions.join("; ")}` : null
  ].filter(Boolean);
}

function formatSummaryValue(value) {
  if (value === undefined || value === null) return "";
  if (typeof value === "object") return JSON.stringify(value);
  return String(value);
}

function cleanString(value) {
  if (value === undefined || value === null) return undefined;
  const text = String(value).trim();
  return text || undefined;
}

function numberOrUndefined(value) {
  if (value === undefined || value === null || value === "") return undefined;
  const number = Number(value);
  return Number.isFinite(number) ? number : undefined;
}

function formatCountry(value) {
  const country = cleanString(value);
  if (!country) return "USA";
  if (/^(united states|us|u\.s\.|u\.s\.a\.|usa)$/i.test(country)) return "USA";
  return country;
}

function removeEmptyValues(value) {
  return Object.fromEntries(
    Object.entries(value).filter(([, entry]) => entry !== undefined && entry !== null && entry !== "")
  );
}

async function createServiceTitanBooking(booking) {
  const env = getEnvironment();
  const appKey = requireEnv("SERVICETITAN_APP_KEY");
  const endpointInfo = getBookingsEndpoint(env);
  const url = endpointInfo.url;
  const postBooking = async (token) => fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Authorization": `Bearer ${token}`,
      "ST-App-Key": appKey
    },
    body: JSON.stringify(booking),
    signal: AbortSignal.timeout(10000)
  });

  let token = await getAccessToken(env);
  let response = await postBooking(token);
  if (response.status === 401) {
    cachedToken = null;
    token = await getAccessToken(env);
    response = await postBooking(token);
  }

  const text = await response.text();
  const data = parseJsonResponse(text);

  if (!response.ok) {
    const error = new Error(`ServiceTitan booking request failed with status ${response.status}.`);
    error.statusCode = 502;
    error.publicCode = "servicetitan_booking_rejected";
    error.diagnostics = {
      service: "ServiceTitan bookings",
      status: response.status,
      statusText: response.statusText,
      endpoint: redactServiceTitanUrl(url),
      endpointTemplate: endpointInfo.template,
      response: parseDiagnosticResponse(text),
      requestShape: {
        hasName: Boolean(booking.name),
        hasAddress: Boolean(booking.address),
        contacts: Array.isArray(booking.contacts) ? booking.contacts.map((contact) => contact.type) : [],
        hasBusinessUnitId: Boolean(booking.businessUnitId),
        hasJobTypeId: Boolean(booking.jobTypeId),
        hasCampaignId: Boolean(booking.campaignId),
        hasExternalId: Boolean(booking.externalId)
      }
    };
    throw error;
  }

  return data;
}

function getBookingsEndpoint(env) {
  const tenantId = cleanString(requireEnv("SERVICETITAN_TENANT_ID"));
  const bookingProvider = cleanString(process.env.SERVICETITAN_BOOKING_PROVIDER || SERVICETITAN_DEFAULTS.bookingProvider);
  return {
    template: "/crm/v2/tenant/{tenant}/booking-provider/{booking_provider}/bookings",
    url: `${env.apiBaseUrl}/crm/v2/tenant/${encodeURIComponent(tenantId)}/booking-provider/${encodeURIComponent(bookingProvider)}/bookings`
  };
}

function parseJsonResponse(text) {
  if (!text) return {};

  try {
    return JSON.parse(text);
  } catch {
    return {};
  }
}

async function getAccessToken(env) {
  if (cachedToken && cachedToken.expiresAt > Date.now() + 30000) {
    return cachedToken.accessToken;
  }

  const params = new URLSearchParams({
    grant_type: "client_credentials",
    client_id: requireEnv("SERVICETITAN_CLIENT_ID").trim(),
    client_secret: requireEnv("SERVICETITAN_CLIENT_SECRET").trim()
  });

  const url = `${env.authBaseUrl}/connect/token`;
  const response = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: params,
    signal: AbortSignal.timeout(10000)
  });

  const text = await response.text();
  const data = parseJsonResponse(text);

  if (!response.ok) {
    const error = new Error(`ServiceTitan token request failed with status ${response.status}.`);
    error.statusCode = 502;
    error.publicCode = "servicetitan_token_failed";
    error.diagnostics = {
      service: "ServiceTitan OAuth",
      status: response.status,
      statusText: response.statusText,
      endpoint: redactServiceTitanUrl(url),
      response: parseDiagnosticResponse(text),
      environment: process.env.SERVICETITAN_ENV || "integration",
      credentialShape: {
        hasClientId: Boolean(process.env.SERVICETITAN_CLIENT_ID),
        clientIdLength: String(process.env.SERVICETITAN_CLIENT_ID || "").length,
        clientIdTrimmedLength: String(process.env.SERVICETITAN_CLIENT_ID || "").trim().length,
        clientIdHasOuterWhitespace: hasOuterWhitespace(process.env.SERVICETITAN_CLIENT_ID),
        hasClientSecret: Boolean(process.env.SERVICETITAN_CLIENT_SECRET),
        clientSecretLength: String(process.env.SERVICETITAN_CLIENT_SECRET || "").length,
        clientSecretTrimmedLength: String(process.env.SERVICETITAN_CLIENT_SECRET || "").trim().length,
        clientSecretHasOuterWhitespace: hasOuterWhitespace(process.env.SERVICETITAN_CLIENT_SECRET)
      }
    };
    throw error;
  }

  cachedToken = {
    accessToken: data.access_token,
    expiresAt: Date.now() + ((data.expires_in || 900) * 1000)
  };

  return cachedToken.accessToken;
}

function getEnvironment() {
  const name = process.env.SERVICETITAN_ENV || "integration";
  const env = ENVIRONMENTS[name];

  if (!env) {
    throw new Error(`Unknown SERVICETITAN_ENV: ${name}`);
  }

  return env;
}

function requireEnv(name) {
  const value = process.env[name];

  if (!value) {
    const error = new Error(`Missing environment variable: ${name}`);
    error.statusCode = 500;
    error.publicCode = "missing_env";
    error.diagnostics = {
      missing: name,
      configured: {
        SERVICETITAN_ENV: Boolean(process.env.SERVICETITAN_ENV),
        SERVICETITAN_CLIENT_ID: Boolean(process.env.SERVICETITAN_CLIENT_ID),
        SERVICETITAN_CLIENT_SECRET: Boolean(process.env.SERVICETITAN_CLIENT_SECRET),
        SERVICETITAN_APP_KEY: Boolean(process.env.SERVICETITAN_APP_KEY),
        SERVICETITAN_TENANT_ID: Boolean(process.env.SERVICETITAN_TENANT_ID),
        SERVICETITAN_BOOKING_PROVIDER: Boolean(process.env.SERVICETITAN_BOOKING_PROVIDER)
      }
    };
    throw error;
  }

  return value;
}

function hasOuterWhitespace(value) {
  if (value === undefined || value === null) return false;
  return String(value) !== String(value).trim();
}

function parseDiagnosticResponse(text) {
  if (!text) return null;

  const parsed = parseJsonResponse(text);
  if (Object.keys(parsed).length) return sanitizeDiagnostic(parsed);

  return sanitizeDiagnostic(text);
}

function sanitizeDiagnostic(value) {
  if (typeof value === "string") {
    return value
      .replace(/client_secret=[^&\s]+/gi, "client_secret=[redacted]")
      .replace(/access_token[\"']?\s*[:=]\s*[\"']?[^\"'\s,}]+/gi, "access_token:[redacted]");
  }

  if (Array.isArray(value)) return value.map(sanitizeDiagnostic);

  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([key, entry]) => {
        if (/secret|token|password|authorization/i.test(key)) {
          return [key, "[redacted]"];
        }
        return [key, sanitizeDiagnostic(entry)];
      })
    );
  }

  return value;
}

function redactServiceTitanUrl(url) {
  return String(url).replace(/tenant\/\d+/i, "tenant/[tenant]");
}
