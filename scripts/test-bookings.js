const assert = require("node:assert/strict");
const handler = require("../api/bookings");

function makeResponse() {
  return {
    statusCode: 200,
    headers: {},
    body: null,
    setHeader(name, value) {
      this.headers[name] = value;
    },
    status(code) {
      this.statusCode = code;
      return this;
    },
    json(body) {
      this.body = body;
      return this;
    },
    end() {
      return this;
    }
  };
}

async function request(body) {
  const res = makeResponse();
  await handler({ method: "POST", body }, res);
  return res;
}

function checkpoint(overrides = {}) {
  return {
    bookingAction: "record_only",
    leadStage: "result_gate",
    lifecycleEvent: "quiz_email_captured",
    leadId: "est-lead-test-123",
    quizId: "test-quiz",
    quizName: "Test Quiz",
    name: "Test Customer",
    email: "test@example.com",
    zip: "75062",
    selectedResult: { id: "result-a", title: "Result A" },
    serviceArea: { checked: true, eligible: true, zip: "75062" },
    submittedAt: "2026-08-11T12:00:00.000Z",
    ...overrides
  };
}

async function run() {
  const originalEnv = { ...process.env };
  const originalFetch = global.fetch;
  delete process.env.LEAD_WEBHOOK_URL;
  delete process.env.ZAPIER_LEAD_WEBHOOK_URL;
  delete process.env.EMAIL_LIFECYCLE_PROVIDER;
  process.env.SERVICETITAN_DRY_RUN = "true";

  try {
    const inArea = await request(checkpoint());
    assert.equal(inArea.statusCode, 200);
    assert.equal(inArea.body.lifecycle.provider, "disabled");
    assert.equal(inArea.body.lifecycle.delivered, false);
    assert.equal(inArea.body.lifecycle.event.eventName, "quiz_email_captured");
    assert.equal(inArea.body.lifecycle.event.leadId, "est-lead-test-123");
    assert.equal(inArea.body.lifecycle.event.serviceArea.status, "in_area");

    const outOfArea = await request(checkpoint({
      zip: "00000",
      serviceArea: { checked: true, eligible: false, zip: "00000" }
    }));
    assert.equal(outOfArea.statusCode, 200);
    assert.equal(outOfArea.body.lifecycle.event.serviceArea.status, "out_of_area");

    process.env.EMAIL_LIFECYCLE_PROVIDER = "loops";
    process.env.LOOPS_SEND_ENABLED = "true";
    process.env.LOOPS_API_KEY = "loops-test-key";
    process.env.LOOPS_RESULT_TRANSACTIONAL_ID = "template-test";
    const emailRequests = [];
    global.fetch = async (url, options = {}) => {
      emailRequests.push({ url: String(url), options, body: JSON.parse(options.body || "{}") });
      return { ok: true, status: 200 };
    };
    const emailed = await request(checkpoint({ selectedResult: { id: "result-a", title: "Result A", message: "Your result." } }));
    assert.equal(emailed.statusCode, 200);
    assert.equal(emailed.body.lifecycle.delivered, true);
    assert.equal(emailRequests.length, 1);
    assert.equal(emailRequests[0].body.transactionalId, "template-test");
    assert.equal(emailRequests[0].body.addToAudience, false);
    assert.equal(emailRequests[0].body.dataVariables.resultMessage, "Your result.");
    assert.match(emailRequests[0].options.headers["Idempotency-Key"], /^quiz-result-[0-9a-f]{64}$/);
    global.fetch = async () => ({ ok: false, status: 503 });
    const emailFailed = await request(checkpoint({ leadId: "est-lead-email-failed" }));
    assert.equal(emailFailed.statusCode, 200);
    assert.equal(emailFailed.body.lifecycle.configured, true);
    assert.equal(emailFailed.body.lifecycle.delivered, false);
    assert.equal(emailFailed.body.lifecycle.error, "provider_rejected");
    global.fetch = originalFetch;
    delete process.env.EMAIL_LIFECYCLE_PROVIDER;

    process.env.EMAIL_LIFECYCLE_PROVIDER = "klaviyo";
    process.env.KLAVIYO_EVENTS_ENABLED = "true";
    process.env.KLAVIYO_API_KEY = "klaviyo-test-key";
    const klaviyoRequests = [];
    let klaviyoStatus = 202;
    const mockKlaviyo = (url, options) => {
      assert.equal(String(url), "https://a.klaviyo.com/api/events");
      klaviyoRequests.push({ headers: options.headers, attributes: JSON.parse(options.body).data.attributes });
      return { status: klaviyoStatus };
    };
    global.fetch = async (url, options) => mockKlaviyo(url, options);
    const klaviyoPreview = await request(checkpoint());
    assert.equal(klaviyoPreview.body.lifecycle.preview, true);
    assert.equal(klaviyoRequests.length, 0);

    process.env.SERVICETITAN_DRY_RUN = "false";
    process.env.KLAVIYO_EVENTS_ENABLED = "false";
    const klaviyoDisabled = await request(checkpoint());
    assert.equal(klaviyoDisabled.body.lifecycle.accepted, false);
    assert.equal(klaviyoRequests.length, 0);
    process.env.KLAVIYO_EVENTS_ENABLED = "true";
    process.env.KLAVIYO_QUIZ_IDS = "tankless-cost-estimator, test-quiz";
    const klaviyoCheckpoint = checkpoint({
      zip: "00000",
      serviceArea: { checked: true, eligible: false, zip: "00000" },
      selectedResult: { id: "result-a", title: "Result A", message: "Your result." },
      pricing: { low: 2400, high: 3600 },
      phone: "2145551212",
      street: "Do not forward",
      answers: { free_text: "Do not forward" },
      attribution: { lastTouch: { utms: { utm_source: "google" }, clickIds: { gclid: "do-not-forward" } } }
    });
    const unrelatedQuiz = await request({ ...klaviyoCheckpoint, quizId: "tankless-or-not" });
    assert.equal(unrelatedQuiz.body.lifecycle.skipped, "quiz_not_enabled");
    assert.equal(klaviyoRequests.length, 0);
    const accepted = await request(klaviyoCheckpoint);
    assert.equal(accepted.body.lifecycle.accepted, true);
    assert.equal(accepted.body.lifecycle.delivered, false);
    assert.equal(klaviyoRequests.length, 1);
    const capture = klaviyoRequests[0].attributes;
    assert.equal(klaviyoRequests[0].headers.Authorization, "Klaviyo-API-Key klaviyo-test-key");
    assert.equal(capture.metric.data.attributes.name, "Quiz Email Captured");
    assert.deepEqual(capture.profile.data.attributes, { email: "test@example.com", first_name: "Test" });
    assert.deepEqual(capture.properties, {
      lead_id: "est-lead-test-123", first_name: "Test",
      quiz_id: "test-quiz", quiz_name: "Test Quiz", result_id: "result-a",
      result_title: "Result A", result_message: "Your result.",
      estimate_low: 2400, estimate_high: 3600,
      zip: "00000", service_area_status: "out_of_area", utm_source: "google"
    });
    klaviyoStatus = 503;
    const rejected = await request(klaviyoCheckpoint);
    assert.equal(rejected.statusCode, 200);
    assert.equal(rejected.body.lifecycle.error, "provider_rejected");
    assert.equal(klaviyoRequests[1].attributes.unique_id, capture.unique_id);
    klaviyoStatus = 202;
    process.env.SERVICETITAN_DRY_RUN = "true";
    delete process.env.EMAIL_LIFECYCLE_PROVIDER;

    const invalid = await request(checkpoint({ zip: "" }));
    assert.equal(invalid.statusCode, 400);

    const completed = await request({
      ...checkpoint(),
      bookingAction: undefined,
      leadStage: "booking_submit",
      lifecycleEvent: undefined,
      phone: "2145551212"
    });
    assert.equal(completed.statusCode, 200);
    assert.equal(completed.body.lifecycle.preview, true);
    assert.equal(completed.body.lifecycle.event.eventName, "booking_completed");
    assert.equal(completed.body.lifecycle.event.leadId, "est-lead-test-123");
    assert.equal(completed.body.lifecycle.event.booking.dryRun, true);

    process.env.SERVICETITAN_DRY_RUN = "false";
    process.env.SERVICETITAN_APP_KEY = "ak1-test";
    process.env.SERVICETITAN_CLIENT_ID = "client-test";
    process.env.SERVICETITAN_CLIENT_SECRET = "secret-test";
    process.env.SERVICETITAN_TENANT_ID = "tenant-test";
    process.env.SERVICETITAN_BOOKING_PROVIDER = "85648468";
    const serviceTitanRequests = [];
    global.fetch = async (url, options = {}) => {
      if (String(url).endsWith("/connect/token")) {
        return {
          ok: true,
          status: 200,
          statusText: "OK",
          text: async () => JSON.stringify({ access_token: "token-test", expires_in: 900 })
        };
      }
      serviceTitanRequests.push({ url: String(url), body: JSON.parse(options.body || "{}") });
      return {
        ok: true,
        status: 200,
        statusText: "OK",
        text: async () => JSON.stringify({ id: 987654 })
      };
    };
    process.env.EMAIL_LIFECYCLE_PROVIDER = "loops";
    const booked = await request({
      ...checkpoint(),
      bookingAction: undefined,
      leadStage: "booking_submit",
      lifecycleEvent: undefined,
      resultEmailCheckpointSent: true,
      phone: "2145551212",
      readableAnswers: [
        { questionId: "priority", question: "What matters most?", answer: "Long-lasting product" }
      ]
    });
    assert.equal(booked.statusCode, 200);
    assert.equal(serviceTitanRequests.length, 1);
    assert.equal(booked.body.bookingId, 987654);
    assert.match(serviceTitanRequests[0].body.summary, /What matters most\?: Long-lasting product/);
    assert.equal(booked.body.lifecycle.event.eventName, "booking_completed");
    assert.equal(booked.body.lifecycle.event.leadId, "est-lead-test-123");
    assert.equal(booked.body.lifecycle.event.booking.id, 987654);

    const mockServiceTitan = global.fetch;
    global.fetch = async (url, options) => String(url) === "https://a.klaviyo.com/api/events"
      ? mockKlaviyo(url, options)
      : mockServiceTitan(url, options);
    process.env.EMAIL_LIFECYCLE_PROVIDER = "klaviyo";
    const klaviyoBooked = await request({
      ...checkpoint(),
      bookingAction: undefined,
      leadStage: "booking_submit",
      lifecycleEvent: undefined,
      phone: "2145551212"
    });
    assert.equal(klaviyoBooked.body.lifecycle.accepted, true);
    assert.equal(serviceTitanRequests.length, 2);
    assert.equal(klaviyoRequests.length, 3);
    const bookingEvent = klaviyoRequests[2].attributes;
    assert.equal(bookingEvent.metric.data.attributes.name, "Quiz Booking Completed");
    assert.deepEqual(bookingEvent.profile.data.attributes, { email: "test@example.com", first_name: "Test" });
    assert.equal(bookingEvent.properties.booking_id, "987654");
    assert.equal(bookingEvent.properties.lead_id, capture.properties.lead_id);
    assert.notEqual(bookingEvent.unique_id, capture.unique_id);
    delete process.env.EMAIL_LIFECYCLE_PROVIDER;

    // Campaign ID mapping from UTMs / source-medium / channel
    process.env.SERVICETITAN_DRY_RUN = "true";
    process.env.SERVICETITAN_CAMPAIGN_ID = "1000";
    process.env.SERVICETITAN_CAMPAIGN_ID_MAP = JSON.stringify({
      wh_diag_search: 2001,
      "google/cpc": 2002,
      klaviyo: 2003,
      paid_search: 2004
    });

    const mappedByCampaign = await request({
      ...checkpoint(),
      bookingAction: undefined,
      leadStage: "booking_submit",
      lifecycleEvent: undefined,
      phone: "2145551212",
      attribution: {
        lastTouch: {
          channel: "paid_search",
          source: "google",
          medium: "cpc",
          campaign: "wh_diag_search",
          clickIds: { gclid: "abc123" }
        }
      }
    });
    assert.equal(mappedByCampaign.statusCode, 200);
    assert.equal(mappedByCampaign.body.booking.campaignId, 2001);
    assert.match(mappedByCampaign.body.booking.summary, /Last touch campaign: wh_diag_search/);
    assert.match(mappedByCampaign.body.booking.summary, /Last touch click IDs: gclid=abc123/);

    const mappedBySourceMedium = await request({
      ...checkpoint(),
      bookingAction: undefined,
      leadStage: "booking_submit",
      lifecycleEvent: undefined,
      phone: "2145551212",
      attribution: {
        lastTouch: {
          channel: "paid_search",
          source: "google",
          medium: "cpc",
          campaign: "unmapped_new_campaign"
        }
      }
    });
    assert.equal(mappedBySourceMedium.statusCode, 200);
    assert.equal(mappedBySourceMedium.body.booking.campaignId, 2002);

    const mappedByChannel = await request({
      ...checkpoint(),
      bookingAction: undefined,
      leadStage: "booking_submit",
      lifecycleEvent: undefined,
      phone: "2145551212",
      attribution: {
        lastTouch: {
          channel: "paid_search",
          clickIds: { gclid: "only-gclid-no-utm" }
        }
      }
    });
    assert.equal(mappedByChannel.statusCode, 200);
    assert.equal(mappedByChannel.body.booking.campaignId, 2004);

    delete process.env.SERVICETITAN_CAMPAIGN_ID_MAP;
    delete process.env.SERVICETITAN_CAMPAIGN_ID;
    process.env.SERVICETITAN_DRY_RUN = "false";

    // Live ServiceTitan Marketing v2 campaign lookup by utm_campaign name (with caching + 403 fallback)
    process.env.SERVICETITAN_CAMPAIGN_ID_MAP = JSON.stringify({ "google/cpc": 2002 });
    const campaignLookupUrls = [];
    const liveBookingPayloads = [];
    global.fetch = async (url, options = {}) => {
      const targetUrl = String(url);
      if (targetUrl.endsWith("/connect/token")) {
        return {
          ok: true,
          status: 200,
          statusText: "OK",
          text: async () => JSON.stringify({ access_token: "token-test", expires_in: 900 })
        };
      }
      if (targetUrl.includes("/marketing/v2/tenant/")) {
        campaignLookupUrls.push(targetUrl);
        if (targetUrl.includes("Blocked+Scope+Campaign") || targetUrl.includes("Blocked%20Scope%20Campaign")) {
          return { ok: false, status: 403, statusText: "Forbidden", text: async () => "Forbidden" };
        }
        return {
          ok: true,
          status: 200,
          statusText: "OK",
          text: async () => JSON.stringify({
            data: [
              { id: 888001, name: "DFW - Water Heater Repair - Search (Partial)" },
              { id: 888999, name: "DFW - Water Heater Repair - Search" }
            ]
          })
        };
      }
      liveBookingPayloads.push(JSON.parse(options.body || "{}"));
      return {
        ok: true,
        status: 200,
        statusText: "OK",
        text: async () => JSON.stringify({ id: 555001 })
      };
    };

    const liveResolved1 = await request({
      ...checkpoint(),
      bookingAction: undefined,
      leadStage: "booking_submit",
      lifecycleEvent: undefined,
      phone: "2145551212",
      attribution: {
        lastTouch: {
          channel: "paid_search",
          source: "google",
          medium: "cpc",
          campaign: "DFW - Water Heater Repair - Search"
        }
      }
    });
    assert.equal(liveResolved1.statusCode, 200);
    assert.equal(liveBookingPayloads[0].campaignId, 888999);
    assert.equal(campaignLookupUrls.length, 1);

    // Second booking with same campaign hits in-memory cache (no second lookup call)
    const liveResolved2 = await request({
      ...checkpoint(),
      bookingAction: undefined,
      leadStage: "booking_submit",
      lifecycleEvent: undefined,
      phone: "2145551212",
      attribution: {
        lastTouch: {
          channel: "paid_search",
          source: "google",
          medium: "cpc",
          campaign: "DFW - Water Heater Repair - Search"
        }
      }
    });
    assert.equal(liveResolved2.statusCode, 200);
    assert.equal(liveBookingPayloads[1].campaignId, 888999);
    assert.equal(campaignLookupUrls.length, 1);

    // 403 on Marketing v2 falls back gracefully to google/cpc in SERVICETITAN_CAMPAIGN_ID_MAP
    const liveFallback = await request({
      ...checkpoint(),
      bookingAction: undefined,
      leadStage: "booking_submit",
      lifecycleEvent: undefined,
      phone: "2145551212",
      attribution: {
        lastTouch: {
          channel: "paid_search",
          source: "google",
          medium: "cpc",
          campaign: "Blocked Scope Campaign"
        }
      }
    });
    assert.equal(liveFallback.statusCode, 200);
    assert.equal(liveBookingPayloads[2].campaignId, 2002);
    delete process.env.SERVICETITAN_CAMPAIGN_ID_MAP;

    process.env.EMAIL_LIFECYCLE_PROVIDER = "klaviyo";
    global.fetch = async (url, options) => mockKlaviyo(url, options);
    delete process.env.SERVICETITAN_APP_KEY;
    const failed = await request({
      ...checkpoint(),
      bookingAction: undefined,
      leadStage: "booking_submit",
      lifecycleEvent: undefined,
      phone: "2145551212"
    });
    assert.equal(failed.statusCode, 500);
    assert.equal(failed.body.lifecycle, undefined);
    assert.equal(klaviyoRequests.length, 3);

    console.log("Booking lifecycle tests passed.");
  } finally {
    global.fetch = originalFetch;
    process.env = originalEnv;
  }
}

run().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
