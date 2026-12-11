"use strict";

const { createHash } = require("crypto");

function emailText(value, limit = 160) {
  return String(value || "").replace(/[<>\r\n]/g, " ").trim().slice(0, limit);
}

function emailAmount(value) {
  const amount = Number(value);
  return Number.isFinite(amount) && amount > 0 ? `$${amount.toLocaleString("en-US")}` : "";
}

function buildResultEmail(event, form) {
  const quoteReview = form.quoteReview && typeof form.quoteReview === "object" ? form.quoteReview : {};
  return {
    transactionalId: process.env.LOOPS_RESULT_TRANSACTIONAL_ID,
    email: event.contact.email,
    addToAudience: false,
    dataVariables: {
      name: emailText(event.contact?.name),
      quizName: emailText(event.quiz?.name),
      resultTitle: emailText(event.result?.title),
      resultMessage: emailText(form.selectedResult?.message || quoteReview.headline, 500),
      quoteAmount: emailAmount(quoteReview.quote),
      guideLow: emailAmount(quoteReview.low),
      guideHigh: emailAmount(quoteReview.high),
      comparisonStatus: emailText(quoteReview.comparisonStatus)
    }
  };
}

async function sendQuizResultEmail(event, form) {
  const apiKey = process.env.LOOPS_API_KEY;
  const transactionalId = process.env.LOOPS_RESULT_TRANSACTIONAL_ID;
  if (process.env.LOOPS_SEND_ENABLED !== "true" || !apiKey || !transactionalId) {
    return { configured: false, delivered: false };
  }

  const payload = buildResultEmail(event, form);
  const idempotencyKey = `quiz-result-${createHash("sha256").update(event.leadId).digest("hex")}`;
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 5000);
  try {
    const response = await fetch("https://app.loops.so/api/v1/transactional", {
      method: "POST",
      headers: {
        Authorization: `Bearer ${apiKey}`,
        "Content-Type": "application/json",
        "Idempotency-Key": idempotencyKey
      },
      body: JSON.stringify(payload),
      signal: controller.signal
    });
    if (response.status === 409) return { configured: true, delivered: false, duplicate: true };
    if (!response.ok) {
      console.error("Quiz result email rejected", { status: response.status, quizId: event.quiz?.id });
      return { configured: true, delivered: false, error: "provider_rejected" };
    }
    return { configured: true, delivered: true };
  } catch (error) {
    console.error("Quiz result email failed", { message: error.message, quizId: event.quiz?.id });
    return { configured: true, delivered: false, error: "provider_unavailable" };
  } finally {
    clearTimeout(timeout);
  }
}

module.exports = { buildResultEmail, sendQuizResultEmail };
