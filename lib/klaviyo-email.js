"use strict";

const { createHash } = require("crypto");

const METRICS = {
  quiz_email_captured: "Quiz Email Captured",
  booking_completed: "Quiz Booking Completed"
};

function eventText(value, limit = 160) {
  return typeof value === "string" ? value.replace(/[<>\r\n]/g, " ").trim().slice(0, limit) || undefined : undefined;
}

function eventAmount(value) {
  return Number.isFinite(value) && value >= 0 ? value : undefined;
}

function buildKlaviyoEvent(event, form) {
  const touch = event.attribution?.lastTouch || event.attribution?.current;
  const identity = event.booking?.id ?? event.leadId;
  const uniqueId = createHash("sha256").update(`${event.eventName}:${identity}`).digest("hex");
  const firstName = eventText(event.contact.name)?.split(/\s+/)[0];
  const profileAttributes = firstName
    ? { email: event.contact.email, first_name: firstName }
    : { email: event.contact.email };
  return {
    data: {
      type: "event",
      attributes: {
        metric: { data: { type: "metric", attributes: { name: METRICS[event.eventName] } } },
        profile: { data: { type: "profile", attributes: profileAttributes } },
        time: event.occurredAt,
        unique_id: uniqueId,
        properties: {
          lead_id: event.leadId,
          first_name: firstName,
          quiz_id: eventText(event.quiz?.id),
          quiz_name: eventText(event.quiz?.name),
          result_id: eventText(event.result?.id),
          result_title: eventText(event.result?.title),
          result_message: eventText(form.selectedResult?.message || form.quoteReview?.headline, 500),
          estimate_low: eventAmount(form.quoteReview?.low ?? form.pricing?.low),
          estimate_high: eventAmount(form.quoteReview?.high ?? form.pricing?.high),
          comparison_status: eventText(form.quoteReview?.comparisonStatus),
          zip: eventText(event.contact.zip, 12),
          service_area_status: event.serviceArea?.status,
          booking_id: event.booking?.id != null ? String(event.booking.id) : undefined,
          utm_source: eventText(touch?.utms?.utm_source),
          utm_medium: eventText(touch?.utms?.utm_medium),
          utm_campaign: eventText(touch?.utms?.utm_campaign),
          utm_content: eventText(touch?.utms?.utm_content)
        }
      }
    }
  };
}

async function sendKlaviyoEvent(event, form) {
  const apiKey = process.env.KLAVIYO_API_KEY?.trim();
  if (process.env.KLAVIYO_EVENTS_ENABLED !== "true" || !apiKey || !event.contact?.email || !METRICS[event.eventName]) {
    return { configured: false, accepted: false };
  }

  const allowedQuizIds = (process.env.KLAVIYO_QUIZ_IDS || "").split(",").map((id) => id.trim()).filter(Boolean);
  if (allowedQuizIds.length && !allowedQuizIds.includes(event.quiz?.id)) {
    return { configured: true, accepted: false, skipped: "quiz_not_enabled" };
  }

  try {
    const response = await fetch("https://a.klaviyo.com/api/events", {
      method: "POST",
      headers: {
        Authorization: `Klaviyo-API-Key ${apiKey}`,
        "Content-Type": "application/vnd.api+json",
        revision: "2026-10-15"
      },
      body: JSON.stringify(buildKlaviyoEvent(event, form)),
      signal: AbortSignal.timeout(5000)
    });
    if (response.status === 202) return { configured: true, accepted: true };
    console.warn("Klaviyo quiz event rejected", { status: response.status, eventName: event.eventName, quizId: event.quiz?.id });
    return { configured: true, accepted: false, error: "provider_rejected" };
  } catch {
    console.warn("Klaviyo quiz event failed", { eventName: event.eventName, quizId: event.quiz?.id });
    return { configured: true, accepted: false, error: "provider_unavailable" };
  }
}

module.exports = { sendKlaviyoEvent };
